const crypto = require("crypto");
const User = require("../models/User");
const mongoose = require("mongoose");
const Wallet = require("../models/Wallet");
const Transaction = require("../models/Transaction"); // You MUST track this
const {requestWithdrawal: processWithdrawal} = require("../services/withdrawalService");
const { processSuccessfulWalletFunding } = require("../services/walletFundingService");



exports.fundWallet = async (req, res) => {
    let pendingTransaction;

    try {
        const userId = req.user?.id;
        const { amount } = req.body;

        if (!userId) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        const fundAmount = Number(amount);

        if (
            !Number.isFinite(fundAmount) ||
            fundAmount <= 0 ||
            !Number.isSafeInteger(Math.round(fundAmount * 100)) ||
            Math.abs(fundAmount * 100 - Math.round(fundAmount * 100)) > 0.000001
        ) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid deposit amount with no more than two decimal places."
            });
        }

        const amountInKobo = Math.round(fundAmount * 100);
        const normalizedAmount = amountInKobo / 100;

        const requestOrigin = req.get("origin");

        const allowedCallbackOrigins = [
            process.env.FRONTEND_URL,
            "http://localhost:5173",
            "http://127.0.0.1:5173"
        ].filter(Boolean);

        const callbackOrigin = allowedCallbackOrigins.includes(requestOrigin)
            ? requestOrigin
            : process.env.FRONTEND_URL;

        const callbackUrl = callbackOrigin
            ? `${callbackOrigin.replace(/\/$/, "")}/wallet`
            : null;

        const user = await User.findById(userId).select("email isActive");

        if (!user) {
            return res.status(404).json({
                success: false,
                message: "User account not found."
            });
        }

        if (!user.isActive) {
            return res.status(403).json({
                success: false,
                message: "Your account is inactive. Contact support."
            });
        }

        const secretKey = process.env.PAYSTACK_SECRET_KEY;

        if (!secretKey) {
            console.error("PAYSTACK_SECRET_KEY is missing.");

            return res.status(500).json({
                success: false,
                message: "Payment service is currently unavailable."
            });
        }

        const reference = `CRAFTAD-${crypto.randomBytes(16).toString("hex")}`;

        pendingTransaction = await Transaction.create({
            user: user._id,
            type: "wallet_fund",
            amount: normalizedAmount,
            reference,
            status: "pending",
            description: "Paystack Wallet Top-up"
        });

        const paystackResponse = await fetch(
            "https://api.paystack.co/transaction/initialize",
            {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${secretKey}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    email: user.email,
                    amount: amountInKobo,
                    currency: "NGN",
                    reference,
                    ...(callbackUrl ? { callback_url: callbackUrl } : {}),
                    metadata: {
                        userId: user._id.toString(),
                        purpose: "wallet_funding"
                    }
                })
            }
        );

        const paystackData = await paystackResponse.json();

        // Only mark a clearly rejected client request as failed.
        const definiteRejection =
            paystackResponse.status >= 400 &&
            paystackResponse.status < 500 &&
            paystackData?.status === false;

        if (definiteRejection) {
            await Transaction.updateOne(
                {
                    _id: pendingTransaction._id,
                    status: "pending"
                },
                {
                    $set: { status: "failed" }
                }
            );

            return res.status(502).json({
                success: false,
                message: paystackData.message || "Unable to initialize payment."
            });
        }

        // Network errors, server errors and ambiguous responses must
        // preserve the pending transaction and return its reference.
        if (!paystackResponse.ok || !paystackData?.status) {
            return res.status(202).json({
                success: false,
                initializationStatus: "unknown",
                message:
                    "Payment initialization could not be confirmed. Keep this reference and contact support if necessary.",
                data: {
                    reference,
                    amount: normalizedAmount,
                    currency: "NGN",
                    paymentStatus: "unknown"
                }
            });
        }

        if (!paystackData.data?.authorization_url) {
            console.error("Paystack returned no authorization URL:", {
                reference
            });

            return res.status(202).json({
                success: false,
                initializationStatus: "unknown",
                message:
                    "Payment initialization could not be confirmed. Keep this reference for support.",
                data: {
                    reference,
                    amount: normalizedAmount,
                    currency: "NGN",
                    paymentStatus: "unknown"
                }
            });
        }

        return res.status(201).json({
            success: true,
            message: "Payment initialized. Complete payment to fund your wallet.",
            data: {
                authorizationUrl: paystackData.data.authorization_url,
                accessCode: paystackData.data.access_code,
                reference,
                amount: normalizedAmount,
                currency: "NGN"
            }
        });

    } catch (error) {
        console.error("Wallet funding initialization error:", error);

        if (pendingTransaction) {
            return res.status(202).json({
                success: false,
                initializationStatus: "unknown",
                message:
                    "Payment initialization could not be confirmed. Keep this reference for verification or support.",
                data: {
                    reference: pendingTransaction.reference,
                    amount: pendingTransaction.amount,
                    currency: "NGN",
                    paymentStatus: "unknown"
                }
            });
        }

        return res.status(500).json({
            success: false,
            message: "Unable to initialize payment."
        });
    }
};
exports.verifyWalletFunding = async (req, res) => {
    try {
        const userId = req.user?.id;
        const { reference } = req.body;

        if (!userId) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        if (
            typeof reference !== "string" ||
            !reference.trim() ||
            reference.length > 100
        ) {
            return res.status(400).json({
                success: false,
                message: "A valid payment reference is required."
            });
        }

        // Only the owner of this Craftad transaction can verify it.
        const transaction = await Transaction.findOne({
            reference: reference.trim(),
            type: "wallet_fund",
            user: userId
        });

        if (!transaction) {
            return res.status(404).json({
                success: false,
                message: "Wallet funding transaction not found."
            });
        }

        if (transaction.status === "successful") {
            return res.status(200).json({
                success: true,
                credited: true,
                paymentStatus: "successful",
                message: "This payment has already been credited."
            });
        }

        if (transaction.status !== "pending") {
            return res.status(409).json({
                success: false,
                credited: false,
                paymentStatus: transaction.status,
                message: "This transaction cannot be verified in its current state."
            });
        }

        const secretKey = process.env.PAYSTACK_SECRET_KEY;

        if (!secretKey) {
            console.error("PAYSTACK_SECRET_KEY is missing.");

            return res.status(500).json({
                success: false,
                message: "Payment verification is currently unavailable."
            });
        }

        const paystackResponse = await fetch(
            `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference.trim())}`,
            {
                method: "GET",
                headers: {
                    Authorization: `Bearer ${secretKey}`
                }
            }
        );

        const paystackData = await paystackResponse.json();

        if (!paystackResponse.ok || !paystackData.status) {
            return res.status(502).json({
                success: false,
                message: paystackData.message ||
                    "Unable to verify payment with Paystack."
            });
        }

        const payment = paystackData.data;

        if (payment?.reference !== reference.trim()) {
            return res.status(502).json({
                success: false,
                message: "Paystack returned a different payment reference."
            });
        }

        // A pending, failed, or abandoned payment must never credit the wallet.
        if (payment.status !== "success") {
            return res.status(200).json({
                success: true,
                credited: false,
                paymentStatus: payment.status || "pending",
                message: "Paystack has not confirmed this payment as successful."
            });
        }

        const result = await processSuccessfulWalletFunding({
            reference: payment.reference,
            amount: payment.amount,
            currency: payment.currency,
            metadata: payment.metadata
        });

        if (
            result.outcome === "credited" ||
            result.outcome === "already_processed"
        ) {
            return res.status(200).json({
                success: true,
                credited: true,
                paymentStatus: "successful",
                message: "Wallet funding confirmed successfully."
            });
        }

        if (result.outcome === "requires_review") {
            return res.status(200).json({
                success: true,
                credited: false,
                paymentStatus: "requires_review",
                message: "Payment requires manual review before the wallet can be credited."
            });
        }

        return res.status(409).json({
            success: false,
            credited: false,
            paymentStatus: result.status || result.outcome,
            message: "Wallet funding could not be processed."
        });
    } catch (error) {
        console.error("Wallet funding verification error:", error);

        return res.status(502).json({
            success: false,
            message: "Unable to verify payment right now. Please try again."
        });
    }
};

exports.getMyWallet = async (req, res) => {

    const userId = req.user.id
    try {
        let wallet = await Wallet.findOne({
            user: userId
        });

        if (!wallet) {
            wallet = await Wallet.create({
                user: userId,
                balance: 0
            });
        }

        return res.status(200).json({
            success: true,
            wallet
        });

    } catch (error) {
        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

exports.resolveBank = async (req, res) => {
    const { accountNumber, bankCode } = req.query;

    // 1. Stress test the input
    if (!accountNumber || !bankCode) {
        return res.status(400).json({
            success: false,
            message: "accountNumber and bankCode are required"
        });
    }

    try {
        const secret = process.env.PAYSTACK_SECRET_KEY;
        if (!secret) throw new Error("PAYSTACK_SECRET_KEY is missing from environment variables");

        // 2. Ping Paystack's resolution endpoint
        const response = await fetch(
            `https://api.paystack.co/bank/resolve?account_number=${accountNumber}&bank_code=${bankCode}`,
            {
                method: "GET",
                headers: {
                    Authorization: `Bearer ${secret}`
                }
            }
        );

        const data = await response.json();

        // 3. Handle Paystack rejection (invalid account or bank code)
        if (!data.status) {
            return res.status(400).json({
                success: false,
                message: data.message || "Could not resolve bank account"
            });
        }

        // 4. Return the verified data to the frontend
        return res.status(200).json({
            success: true,
            message: "Bank account verified successfully",
            data: {
                accountName: data.data.account_name,
                accountNumber: data.data.account_number,
                bankId: data.data.bank_id
            }
        });

    } catch (error) {
        console.error("🚨 Bank Resolution Error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error during bank verification"
        });
    }
};

exports.addWithdrawalBank = async (req, res) => {
    // In production, the frontend passes these after step 1 succeeds
    const { accountName, accountNumber, bankCode } = req.body;
    console.log("🚨 JWT PAYLOAD IN ADD-BANK:", req.user);
    const userId = req.user.id

    if (!userId) {
        return res.status(400).json({ success: false, message: "JWT ID missing" });
    }


    if (!accountName || !accountNumber || !bankCode) {
        return res.status(400).json({
            success: false,
            message: "accountName, accountNumber, and bankCode are required"
        });
    }

    try {
        const secret = process.env.PAYSTACK_SECRET_KEY;

        // 1. Register the account with Paystack
        const response = await fetch("https://api.paystack.co/transferrecipient", {
            method: "POST",
            headers: {
                Authorization: `Bearer ${secret}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                type: "nuban",
                name: accountName,
                account_number: accountNumber,
                bank_code: bankCode,
                currency: "NGN"
            })
        });

        const data = await response.json();

        if (!data.status) {
            return res.status(400).json({
                success: false,
                message: data.message || "Failed to create transfer recipient"
            });
        }

        const recipientCode = data.data.recipient_code;

        // 2. Save the recipient code permanently in the artisan's wallet
        await Wallet.findOneAndUpdate(
            { user: userId },
            {
                $set: {
                    bankDetails: {
                        accountName,
                        accountNumber,
                        bankCode,
                        recipientCode
                    }
                }
            },
            { returnDocument: "after", upsert: true }
        );

        return res.status(200).json({
            success: true,
            message: "Bank account linked successfully",
            data: { recipientCode }
        });

    } catch (error) {
        console.error("🚨 Recipient Creation Error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error during recipient creation"
        });
    }
};

exports.requestWithdrawal = async (req, res) => {
    try {
        const userId = req.user?.id;

        if (!userId) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        const result = await processWithdrawal({
            userId,
            amount: req.body.amount,
            idempotencyKey: req.get("Idempotency-Key")
        });

        const responseStatus =
            result.status === "pending" && !result.idempotentReplay
                ? 202
                : 200;

        return res.status(responseStatus).json({
            success: true,
            message: result.message,
            data: result
        });

    } catch (error) {
        console.error("[Withdrawal Controller]:", error);

        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.message || "Unable to process withdrawal."
        });
    }
};
