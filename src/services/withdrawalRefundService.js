
const mongoose = require("mongoose");
const Wallet = require("../models/Wallet");
const Transaction = require("../models/Transaction");

const createError = (message, statusCode = 400) => {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
};


const flagWithdrawalForReview = async ({
         reference,
         transferStatus,
         reason
    }) => {
    if (
        typeof reference !== "string" ||
        !reference.trim() ||
        !["success", "failed", "reversed"].includes(transferStatus)
    ) {
        throw createError("Invalid withdrawal review details.");
    }

    const session = await mongoose.startSession();

    try {
        let result = {
            flagged: false,
            reference
        };

        await session.withTransaction(async () => {
            const withdrawal = await Transaction.findOne({
                reference,
                type: "withdrawal"
            }).session(session);

            if (!withdrawal) {
                throw createError("Withdrawal transaction not found.", 404);
            }

            // A previous refund must never be silently overwritten.
            const existingRefund = await Transaction.findOne({
                relatedTransaction: withdrawal._id,
                type: "withdrawal_refund"
            }).session(session);

            const updated = await Transaction.findOneAndUpdate(
                {
                    _id: withdrawal._id,
                    status: { $ne: "requires_review" }
                },
                {
                    $set: {
                        status: "requires_review",
                        "paystack.transferStatus": transferStatus,
                        "paystack.lastWebhookAt": new Date(),
                        description: `MANUAL REVIEW REQUIRED: ${reason}`
                    }
                },
                {
                    new: true,
                    session
                }
            );

            result = {
                flagged: Boolean(updated) || withdrawal.status === "requires_review",
                alreadyFlagged: !updated,
                hasExistingRefund: Boolean(existingRefund),
                reference,
                previousStatus: withdrawal.status
            };
        });

        return result;
    } finally {
        await session.endSession();
    }
};


const refundWithdrawal = async ({
         reference,
         transferStatus,
         amount,
         currency,
         source = "webhook"
    }) => {
    if (
        typeof reference !== "string" ||
        !reference.trim() ||
        !["failed", "reversed"].includes(transferStatus) ||
        !Number.isSafeInteger(amount) ||
        amount <= 0 ||
        currency !== "NGN"
    ) {
        throw createError("Invalid withdrawal refund details.");
    }

    const session = await mongoose.startSession();

    try {
        let result = {
            refunded: false,
            reference
        };

        await session.withTransaction(async () => {
            const withdrawal = await Transaction.findOne({
                reference,
                type: "withdrawal"
            }).session(session);

            if (!withdrawal) {
                throw createError("Withdrawal transaction not found.", 404);
            }
            // Paystack sends kobo; Craftad stores naira.
            const expectedAmountInKobo = Math.round(withdrawal.amount * 100);

            if (expectedAmountInKobo !== amount) {
                throw createError(
                    "Withdrawal amount does not match the Paystack event.",
                    400
                );
            }

            // A previously processed refund must never credit the wallet twice.
            const existingRefund = await Transaction.findOne({
                relatedTransaction: withdrawal._id,
                type: "withdrawal_refund"
            }).session(session);

            if (existingRefund) {
                result = {
                    refunded: false,
                    duplicate: true,
                    reference,
                    refundReference: existingRefund.reference
                };
                return;
            }

            // A failed or reversed event is only valid for an outstanding
            // withdrawal. A successful transfer must not be refunded by a
            // transfer.failed event.
            const allowedStatuses = transferStatus === "reversed"
                ? ["pending", "successful", "requires_review"]
                : ["pending", "requires_review"];

            if (!allowedStatuses.includes(withdrawal.status)) {
                result = {
                    refunded: false,
                    ignored: true,
                    reference,
                    currentStatus: withdrawal.status
                };
                return;
            }

            const updatedWithdrawal = await Transaction.findOneAndUpdate(
                {
                    _id: withdrawal._id,
                    status: { $in: allowedStatuses }
                },
                {
                    $set: {
                        status: "failed",
                        "paystack.transferStatus": transferStatus,
                        [source === "admin_reconciliation"
                            ? "paystack.lastVerifiedAt"
                            : "paystack.lastWebhookAt"]: new Date()
                    }
                },
                {
                    new: true,
                    session
                }
            );

            if (!updatedWithdrawal) {
                throw createError(
                    "Withdrawal status changed before refund could be processed.",
                    409
                );
            }

            const refundReference = `REFUND-${reference}`;

            await Transaction.create(
                [{
                    user: withdrawal.user,
                    type: "withdrawal_refund",
                    amount: withdrawal.amount,
                    reference: refundReference,
                    status: "successful",
                    description:
                        `Refund for ${transferStatus} withdrawal ${reference}`,
                    relatedTransaction: withdrawal._id
                }],
                { session }
            );

            const wallet = await Wallet.findOneAndUpdate(
                { user: withdrawal.user },
                {
                    $inc: {
                        balance: withdrawal.amount
                    }
                },
                {
                    new: true,
                    session
                }
            );

            if (!wallet) {
                throw createError(
                    "Wallet not found while refunding withdrawal.",
                    404
                );
            }

            result = {
                refunded: true,
                reference,
                refundReference,
                amount: withdrawal.amount,
                transferStatus
            };
        });

        return result;

    } finally {
        await session.endSession();
    }
};

module.exports = {
    refundWithdrawal,
    flagWithdrawalForReview
};