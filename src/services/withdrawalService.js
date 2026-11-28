
const crypto = require("crypto");
const mongoose = require("mongoose");

const Wallet = require("../models/Wallet");
const Transaction = require("../models/Transaction");

const PAYSTACK_TRANSFER_URL = "https://api.paystack.co/transfer";

const createError = (message, statusCode = 400) => {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
};

const createWithdrawalReference = () => {
    return `craftad-wd-${crypto.randomBytes(16).toString("hex")}`;
};

const createRequestHash = (amountInKobo) => {
    const request = {
        type: "withdrawal",
        currency: "NGN",
        amountInKobo
    };

    return crypto
        .createHash("sha256")
        .update(JSON.stringify(request))
        .digest("hex");
};

const buildExistingWithdrawalResponse = (transaction, requestHash) => {
    if (transaction.requestHash !== requestHash) {
        throw createError(
            "This idempotency key has already been used for a different withdrawal request.",
            409
        );
    }

    const transferStatus =
        transaction.paystack?.transferStatus || "pending";

    const messages = {
        pending:
            "This withdrawal request has already been submitted and is awaiting confirmation. Please do not submit it again.",
        successful:
            "This withdrawal has already been confirmed.",
        failed:
            "This withdrawal has already failed. Check your wallet transaction history.",
        requires_review:
            "This withdrawal is currently under review."
    };

    return {
        reference: transaction.reference,
        amount: transaction.amount,
        status: transaction.status,
        transferCode: transaction.paystack?.transferCode || null,
        transferStatus,
        requiresOtp: transferStatus === "otp",
        idempotentReplay: true,
        message:
            messages[transaction.status] ||
            "This withdrawal request has already been processed."
    };
};

const findExistingWithdrawal = async ({
                                          userId,
                                          idempotencyKey,
                                          requestHash
                                      }) => {
    const existing = await Transaction.findOne({
        user: userId,
        type: "withdrawal",
        idempotencyKey
    });

    if (!existing) {
        return null;
    }

    return buildExistingWithdrawalResponse(existing, requestHash);
};

const requestWithdrawal = async ({
                                     userId,
                                     amount,
                                     idempotencyKey
                                 }) => {
    if (!mongoose.isValidObjectId(userId)) {
        throw createError("Invalid user account.", 401);
    }

    // STEP 1: Validate the idempotency key.
    if (typeof idempotencyKey !== "string") {
        throw createError(
            "An Idempotency-Key header is required for withdrawals."
        );
    }

    const normalizedKey = idempotencyKey.trim();

    if (normalizedKey.length < 8 || normalizedKey.length > 128) {
        throw createError(
            "Idempotency-Key must contain between 8 and 128 characters."
        );
    }

    // STEP 2: Validate and normalize the withdrawal amount.
    const numericAmount = Number(amount);

    if (
        amount === undefined ||
        amount === null ||
        amount === "" ||
        !Number.isFinite(numericAmount) ||
        numericAmount < 1000 ||
        Math.round(numericAmount * 100) !== numericAmount * 100
    ) {
        throw createError(
            "Withdrawal amount must be at least 1,000 NGN and have no more than two decimal places."
        );
    }

    const amountInKobo = Math.round(numericAmount * 100);

    if (!Number.isSafeInteger(amountInKobo)) {
        throw createError("Withdrawal amount is too large.");
    }

    const requestHash = createRequestHash(amountInKobo);

    // STEP 3: Check whether this request has already been processed.
    // A replay must never deduct funds or call Paystack again.
    const existingWithdrawal = await findExistingWithdrawal({
        userId,
        idempotencyKey: normalizedKey,
        requestHash
    });

    if (existingWithdrawal) {
        return existingWithdrawal;
    }

    const secret = process.env.PAYSTACK_SECRET_KEY;

    if (!secret) {
        throw createError("Payment service is not configured.", 503);
    }

    const reference = createWithdrawalReference();

    let recipientCode;
    let transactionId;
    let existingTransaction;

    // STEP 4: Atomically reserve funds and create the withdrawal.
    const session = await mongoose.startSession();

    try {
        await session.withTransaction(async () => {
            // Recheck inside the transaction.
            // The unique index remains the final concurrency protection.
            const existing = await Transaction.findOne({
                user: userId,
                type: "withdrawal",
                idempotencyKey: normalizedKey
            }).session(session);

            if (existing) {
                if (existing.requestHash !== requestHash) {
                    throw createError(
                        "This idempotency key has already been used for a different withdrawal request.",
                        409
                    );
                }

                existingTransaction = existing;
                return;
            }

            const wallet = await Wallet.findOne({ user: userId })
                .session(session);

            if (!wallet) {
                throw createError("Wallet not found.", 404);
            }

            recipientCode = wallet.bankDetails?.recipientCode;

            if (!recipientCode) {
                throw createError("Link a bank account before withdrawing.");
            }

            const updatedWallet = await Wallet.findOneAndUpdate(
                {
                    _id: wallet._id,
                    balance: { $gte: numericAmount }
                },
                {
                    $inc: { balance: -numericAmount }
                },
                {
                    new: true,
                    session
                }
            );

            if (!updatedWallet) {
                throw createError(
                    "Insufficient funds in your Craftad wallet."
                );
            }

            const [transaction] = await Transaction.create(
                [{
                    user: userId,
                    amount: numericAmount,
                    type: "withdrawal",
                    reference,
                    idempotencyKey: normalizedKey,
                    requestHash,
                    status: "pending",
                    description: `Withdrawal to account ${wallet.bankDetails.accountNumber}`,
                    paystack: {
                        recipientCode,
                        transferStatus: "pending"
                    }
                }],
                { session }
            );

            transactionId = transaction._id;
        });
    } catch (error) {
        // Concurrent requests can both pass the initial lookup.
        // The unique index allows only one to create the transaction.
        if (error.code === 11000) {
            const winner = await Transaction.findOne({
                user: userId,
                type: "withdrawal",
                idempotencyKey: normalizedKey
            });

            if (winner) {
                return buildExistingWithdrawalResponse(
                    winner,
                    requestHash
                );
            }
        }

        throw error;
    } finally {
        await session.endSession();
    }

    // A concurrent request may have created this withdrawal
    // while this request was waiting for its database transaction.
    if (existingTransaction) {
        return buildExistingWithdrawalResponse(
            existingTransaction,
            requestHash
        );
    }

    // STEP 5: Initiate Paystack transfer only for the request
    // that successfully created the withdrawal transaction.
    let response;
    let paystackData;

    try {
        response = await fetch(PAYSTACK_TRANSFER_URL, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${secret}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                source: "balance",
                amount: amountInKobo,
                recipient: recipientCode,
                reference,
                reason: "Craftad Artisan Withdrawal"
            })
        });

        paystackData = await response.json();

    } catch (error) {
        console.error(
            `[Withdrawal] Ambiguous Paystack response for ${reference}:`,
            error.message
        );

        return {
            reference,
            amount: numericAmount,
            status: "pending",
            idempotentReplay: false,
            message:
                "Your withdrawal request is being verified. Please do not submit it again."
        };
    }

    // STEP 6: Persist Paystack's response.
    const transfer = paystackData?.data || {};
    const paystackStatus = String(transfer.status || "").toLowerCase();

    const mappedStatus = {
        success: "success",
        pending: "pending",
        otp: "otp",
        failed: "failed",
        reversed: "reversed",
        abandoned: "abandoned",
        blocked: "blocked",
        rejected: "rejected",
        received: "received"
    };

    try {
        await Transaction.updateOne(
            {
                _id: transactionId,
                reference,
                type: "withdrawal",
                status: "pending"
            },
            {
                $set: {
                    "paystack.transferCode": transfer.transfer_code || null,
                    "paystack.transferId": transfer.id || null,
                    "paystack.transferStatus":
                        mappedStatus[paystackStatus] || "pending"
                }
            }
        );
    } catch (error) {
        console.error(
            `[Withdrawal] Could not save Paystack response for ${reference}:`,
            error.message
        );

        return {
            reference,
            amount: numericAmount,
            status: "pending",
            idempotentReplay: false,
            message:
                "Your withdrawal request was submitted but is still being verified."
        };
    }
    // Read the latest state because a webhook may have completed
    // the withdrawal while the original Paystack request was pending.
    const latestTransaction = await Transaction.findById(transactionId)
        .select("status paystack.transferCode paystack.transferStatus")
        .lean();

    if (!latestTransaction) {
        throw createError(
            "Withdrawal transaction could not be found after Paystack response.",
            500
        );
    }

    // Return the webhook-confirmed state instead of an outdated API state.
    if (latestTransaction.status !== "pending") {
        const finalMessages = {
            successful: "Your withdrawal has been confirmed successfully.",
            failed: "Your withdrawal failed and the funds have been returned to your wallet.",
            requires_review: "Your withdrawal is under manual review."
        };

        return {
            reference,
            amount: numericAmount,
            status: latestTransaction.status,
            transferCode:
                latestTransaction.paystack?.transferCode ||
                transfer.transfer_code ||
                null,
            transferStatus:
                latestTransaction.paystack?.transferStatus || "pending",
            requiresOtp:
                latestTransaction.paystack?.transferStatus === "otp",
            idempotentReplay: false,
            message:
                finalMessages[latestTransaction.status] ||
                "Your withdrawal has been processed."
        };
    }
    // STEP 7: Never treat API acceptance as proof of bank settlement.
    if (!paystackData?.status) {
        const rejectionMessage =
            paystackData?.message || "Paystack rejected the transfer.";

        const confirmedRejection =
            response.status >= 400 &&
            paystackData?.status === false;

        if (confirmedRejection) {
            return {
                reference,
                amount: numericAmount,
                status: "pending",
                idempotentReplay: false,
                message:
                    `${rejectionMessage} The request is being reconciled before any refund.`
            };
        }

        return {
            reference,
            amount: numericAmount,
            status: "pending",
            idempotentReplay: false,
            message:
                "Your withdrawal is awaiting confirmation. Please do not submit it again."
        };
    }

    return {
        reference,
        amount: numericAmount,
        status: "pending",
        transferCode: transfer.transfer_code || null,
        transferStatus: paystackStatus || "pending",
        requiresOtp: paystackStatus === "otp",
        idempotentReplay: false,
        message:
            paystackStatus === "otp"
                ? "Your withdrawal requires additional approval."
                : "Withdrawal request submitted. Awaiting transfer confirmation."
    };
};

module.exports = { requestWithdrawal };
