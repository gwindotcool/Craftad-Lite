const mongoose = require("mongoose");
const Wallet = require("../models/Wallet");
const Transaction = require("../models/Transaction");

async function processSuccessfulWalletFunding({
                                                  reference,
                                                  amount,
                                                  currency,
                                                  metadata
                                              }) {
    const session = await mongoose.startSession();

    try {
        let result = { outcome: "not_processed" };

        await session.withTransaction(async () => {
            const transaction = await Transaction.findOne({
                reference,
                type: "wallet_fund"
            }).session(session);

            if (!transaction) {
                result = { outcome: "not_found" };
                return;
            }

            // A webhook and browser verification may arrive at the same time.
            if (transaction.status === "successful") {
                result = { outcome: "already_processed" };
                return;
            }

            if (transaction.status !== "pending") {
                result = {
                    outcome: "not_pending",
                    status: transaction.status
                };
                return;
            }

            const metadataUserId = metadata?.userId;
            const metadataPurpose = metadata?.purpose;

            let reviewReason = null;

            if (
                metadataPurpose !== "wallet_funding" ||
                typeof metadataUserId !== "string" ||
                transaction.user.toString() !== metadataUserId
            ) {
                reviewReason =
                    "MANUAL REVIEW REQUIRED: Paystack metadata does not match the deposit owner or purpose.";
            } else if (
                currency !== "NGN" ||
                !Number.isSafeInteger(amount) ||
                amount <= 0
            ) {
                reviewReason =
                    "MANUAL REVIEW REQUIRED: Paystack returned invalid payment details.";
            } else {
                const expectedAmountInKobo = Math.round(
                    transaction.amount * 100
                );

                if (expectedAmountInKobo !== amount) {
                    reviewReason =
                        `MANUAL REVIEW REQUIRED: Deposit amount mismatch. Expected ${expectedAmountInKobo} kobo; received ${amount} kobo.`;
                }
            }

            if (reviewReason) {
                await Transaction.findOneAndUpdate(
                    {
                        _id: transaction._id,
                        status: "pending"
                    },
                    {
                        $set: {
                            status: "requires_review",
                            description: reviewReason
                        }
                    },
                    {
                        new: true,
                        session
                    }
                );

                result = { outcome: "requires_review" };
                return;
            }

            // Claim the transaction and credit the wallet atomically.
            const claimedTransaction = await Transaction.findOneAndUpdate(
                {
                    _id: transaction._id,
                    status: "pending"
                },
                {
                    $set: { status: "successful" }
                },
                {
                    new: true,
                    session
                }
            );

            if (!claimedTransaction) {
                result = { outcome: "already_processed" };
                return;
            }

            await Wallet.findOneAndUpdate(
                { user: transaction.user },
                {
                    $setOnInsert: {
                        user: transaction.user,
                        currency: "NGN"
                    },
                    $inc: {
                        balance: transaction.amount
                    }
                },
                {
                    upsert: true,
                    new: true,
                    session
                }
            );

            result = {
                outcome: "credited",
                amount: transaction.amount
            };
        });

        return result;
    } finally {
        await session.endSession();
    }
}

module.exports = {
    processSuccessfulWalletFunding
};