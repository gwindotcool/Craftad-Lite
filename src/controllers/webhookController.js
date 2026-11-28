const crypto = require("crypto");
const mongoose = require("mongoose");
const Transaction = require("../models/Transaction");
const { refundWithdrawal,flagWithdrawalForReview } = require("../services/withdrawalRefundService");
const {processSuccessfulWalletFunding} = require("../services/walletFundingService");

exports.paystackWebhook = async (req, res) => {
    try {
        const secret = process.env.PAYSTACK_SECRET_KEY;

        if (!secret) {
            console.error("PAYSTACK_SECRET_KEY is missing.");
            return res.status(500).send("Server configuration error");
        }

        // 1. Verify Paystack's signature against the original raw request body.
        if (!Buffer.isBuffer(req.body)) {
            console.error("Paystack webhook did not receive a raw request body.");
            return res.status(400).send("Invalid request body");
        }

        const signature = req.headers["x-paystack-signature"];

        if (typeof signature !== "string") {
            return res.status(400).send("Missing signature");
        }

        const expectedSignature = crypto
            .createHmac("sha512", secret)
            .update(req.body)
            .digest();

        const receivedSignature = Buffer.from(signature, "hex");

        if (
            receivedSignature.length !== expectedSignature.length ||
            !crypto.timingSafeEqual(receivedSignature, expectedSignature)
        ) {
            console.error("Invalid Paystack webhook signature.");
            return res.status(400).send("Invalid signature");
        }

        // 2. Parse the event only after signature verification.
        let event;

        try {
            event = JSON.parse(req.body.toString("utf8"));
        } catch (parseError) {
            console.error("Invalid Paystack webhook JSON:", parseError.message);
            return res.status(400).send("Invalid JSON payload");
        }

        if (!event || typeof event.event !== "string" || !event.data) {
            return res.status(400).send("Invalid webhook event");
        }

        // ==========================================
        // SCENARIO 1: WALLET DEPOSIT SUCCESS
        // ==========================================
        if (event.event === "charge.success") {
            const {
                reference,
                amount,
                currency,
                status,
                metadata
            } = event.data;

            if (
                typeof reference !== "string" ||
                !reference ||
                status !== "success"
            ) {
                console.error("Invalid wallet deposit event:", reference);

                return res.status(200).send(
                    "Event received; payment rejected"
                );
            }

            const result = await processSuccessfulWalletFunding({
                reference,
                amount,
                currency,
                metadata
            });

            if (result.outcome === "credited") {
                console.log(
                    `Wallet funded: ${result.amount} NGN, reference ${reference}`
                );
            } else if (result.outcome === "already_processed") {
                console.log(
                    `Duplicate wallet funding event ignored: ${reference}`
                );
            } else {
                console.log(
                    `Wallet funding event not credited: ${reference}`,
                    result
                );
            }
        }
            // ==========================================
            // SCENARIO 2: WITHDRAWAL TRANSFER SUCCESS
        // ==========================================
        else if (event.event === "transfer.success") {
            const {
                reference,
                amount,
                currency,
                status,
                transfer_code,
                id: transferId
            } = event.data;

            if (typeof reference !== "string" || !reference) {
                return res.status(400).send("Invalid transfer reference");
            }
            if (
                !Number.isSafeInteger(amount) ||
                amount <= 0 ||
                currency !== "NGN" ||
                status !== "success"
            ) {
                return res.status(400).send("Invalid transfer details");
            }

// Verify the Paystack amount against our withdrawal record
// BEFORE opening the transaction that marks it successful.
            const existingWithdrawal = await Transaction.findOne({
                reference,
                type: "withdrawal"
            });

            if (!existingWithdrawal) {
                console.error(`Withdrawal transaction not found: ${reference}`);
                return res.sendStatus(200);
            }

            const expectedAmountInKobo = Math.round(existingWithdrawal.amount * 100);

            if (expectedAmountInKobo !== amount) {
                await flagWithdrawalForReview({
                    reference,
                    transferStatus: "success",
                    reason: "Paystack success amount does not match Craftad withdrawal amount."
                });

                console.error(`Withdrawal flagged for review: ${reference}`);
                return res.sendStatus(200);
            }

            const session = await mongoose.startSession();
            try {
                await session.withTransaction(async () => {
                    const transaction = await Transaction.findOne({
                        reference,
                        type: "withdrawal"
                    }).session(session);


                    if (!transaction) {
                        console.error(
                            `Withdrawal transaction not found: ${reference}`
                        );
                        return;
                    }

                    if (transaction.status === "successful") {
                        return;
                    }

                    if (transaction.status !== "pending") {
                        console.error(
                            `Cannot mark withdrawal ${reference} successful from status ${transaction.status}`
                        );
                        return;
                    }

                    const paystackUpdates = {
                        status: "successful",
                        "paystack.transferStatus": "success",
                        "paystack.lastWebhookAt": new Date()
                    };

                    if (typeof transfer_code === "string") {
                        paystackUpdates["paystack.transferCode"] = transfer_code;
                    }

                    if (Number.isSafeInteger(transferId)) {
                        paystackUpdates["paystack.transferId"] = transferId;
                    }

                    const updatedTransaction =
                        await Transaction.findOneAndUpdate(
                            {
                                _id: transaction._id,
                                status: "pending"
                            },
                            {
                                $set: paystackUpdates
                            },
                            {
                                new: true,
                                session
                            }
                        );

                    if (!updatedTransaction) {
                        return;
                    }

                    console.log(
                        `Withdrawal marked successful: ${reference}`
                    );
                });
            } finally {
                await session.endSession();
            }
        }

            // ==========================================
            // SCENARIO 3: WITHDRAWAL FAILED OR REVERSED
        // ==========================================
        else if (
            event.event === "transfer.failed" ||
            event.event === "transfer.reversed"
        ) {
            const {
                reference,
                amount,
                currency,
                status
            } = event.data;

            const expectedStatus =
                event.event === "transfer.failed" ? "failed" : "reversed";

            if (
                !Number.isSafeInteger(amount) ||
                amount <= 0 ||
                currency !== "NGN" ||
                status !== expectedStatus
            ) {
                return res.status(400).send("Invalid transfer details");
            }

            if (typeof reference !== "string" || !reference) {
                return res.status(400).send("Invalid transfer reference");
            }

            const transferStatus =
                event.event === "transfer.failed"
                    ? "failed"
                    : "reversed";

            const withdrawal = await Transaction.findOne({
                reference,
                type: "withdrawal"
            });

            if (!withdrawal) {
                console.error(`Withdrawal transaction not found: ${reference}`);
                return res.sendStatus(200);
            }

            const expectedAmountInKobo = Math.round(withdrawal.amount * 100);

            if (expectedAmountInKobo !== amount) {
                await flagWithdrawalForReview({
                    reference,
                    transferStatus,
                    reason: `Paystack ${transferStatus} amount does not match Craftad withdrawal amount.`
                });

                console.error(`Withdrawal flagged for review: ${reference}`);
                return res.sendStatus(200);
            }

            const refundResult = await refundWithdrawal({
                reference,
                transferStatus,
                amount,
                currency
            });

            if (refundResult.refunded) {
                console.log(
                    `Withdrawal ${reference} refunded: ${refundResult.amount} NGN`
                );
            } else {
                console.log(
                    `Withdrawal refund not applied: ${reference}`,
                    refundResult
                );
            }
        }        // Unknown but correctly signed events are acknowledged.
        // They are not allowed to modify wallet balances.

        // Acknowledge only after processing has completed.
        return res.status(200).send("OK");

    } catch (error) {
        console.error("Paystack webhook processing error:", error);

        // Paystack should retry when processing fails.
        if (!res.headersSent) {
            return res.status(500).send("Webhook processing failed");
        }
    }
};
