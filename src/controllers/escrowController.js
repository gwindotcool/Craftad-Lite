const mongoose = require("mongoose");
const Escrow = require("../models/Escrow");
const Job = require("../models/Job");
const Wallet = require("../models/Wallet");
const Application = require("../models/Application");
const PlatformWallet = require("../models/PlatformWallet");
const Transaction = require("../models/Transaction");
const crypto = require("crypto");
const ArtisanProfile = require("../models/ArtisanProfile");
const { releaseJobEscrow } = require("../services/escrowReleaseService");

exports.releaseEscrow = async (req, res) => {
    try {
        const clientId =
            req.user?._id ||
            req.user?.id ||
            req.user?.userId;

        const result = await releaseJobEscrow({
            clientId,
            escrowId: req.params.id
        });

        return res.status(200).json({
            success: true,
            message: "Escrow released successfully. Funds transferred to artisan wallet."
        });

    } catch (error) {
        console.error("Release escrow error:", error);

        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.message || "Failed to release escrow."
        });
    }
};


exports.raiseDispute = async (req, res) => {
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
        const clientId = req.user.id
        const escrowId = req.params.id; // Get the specific transaction from URL
        const { reason } = req.body; // Client MUST provide a reason

        // 1. Payload validation
        if (!reason || reason.trim() === "") {
            throw new Error("Validation Error: A dispute reason is required");
        }

        // 2. Find the escrow
        const escrow = await Escrow.findById(escrowId).session(session);
        if (!escrow) {
            throw new Error("Escrow record not found");
        }

        // 3. Authorization: Only the paying client can dispute
        if (escrow.client.toString() !== clientId.toString()) {
            throw new Error("Unauthorized: Only the client can raise a dispute");
        }

        // 4. State Validation: Can only dispute funds that are currently HELD
        if (escrow.escrowStatus !== "HELD") {
            throw new Error(`Cannot dispute funds. Current status is ${escrow.escrowStatus}`);
        }

        // 5. Update State: Freeze the funds and attach the reason
        escrow.escrowStatus = "DISPUTED";
        escrow.disputeReason = reason;

        await escrow.save({ session });
        await session.commitTransaction();

        return res.status(200).json({
            success: true,
            message: "Funds have been frozen and dispute raised successfully",
            escrow
        });

    } catch (error) {
        await session.abortTransaction();

        const statusCode = error.message.includes("Validation") || error.message.includes("Unauthorized") || error.message.includes("Cannot dispute") ? 400 : 500;

        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.statusCode && error.statusCode < 500
                ? error.message
                : "Internal server error during dispute resolution."
        });
    } finally {
        session.endSession();
    }
};


exports.resolveDispute = async (req, res) => {
    const session = await mongoose.startSession();

    try {
        const adminId = req.admin?._id;
        const escrowId = req.params.id;
        const { resolution } = req.body;

        // 1. Validate the admin and request.
        if (!adminId) {
            const error = new Error("Unauthorized: Admin authentication required");
            error.statusCode = 401;
            throw error;
        }

        if (!mongoose.isValidObjectId(escrowId)) {
            const error = new Error("Invalid escrow ID");
            error.statusCode = 400;
            throw error;
        }

        const validResolutions = ["REFUNDED", "FORCED_RELEASED"];

        if (!validResolutions.includes(resolution)) {
            const error = new Error(
                'Resolution must be exactly "REFUNDED" or "FORCED_RELEASED"'
            );
            error.statusCode = 400;
            throw error;
        }

        let resolvedEscrow;

        // 2. Execute all financial changes in one transaction.
        await session.withTransaction(async () => {

            // Find the escrow.
            const escrow = await Escrow.findById(escrowId).session(session);

            if (!escrow) {
                const error = new Error("Escrow record not found");
                error.statusCode = 404;
                throw error;
            }

            // Only disputed escrows can be resolved.
            if (escrow.escrowStatus !== "DISPUTED") {
                const error = new Error(
                    `Cannot resolve escrow. Current status is ${escrow.escrowStatus}, expected DISPUTED.`
                );
                error.statusCode = 409;
                throw error;
            }
            if (escrow.paymentStatus !== "paid") {
                const error = new Error(
                    "Cannot resolve an escrow that was not successfully funded."
                );
                error.statusCode = 409;
                throw error;
            }

            // Validate the amount before moving money.
            if (!Number.isFinite(escrow.amount) || escrow.amount <= 0) {
                throw new Error("Invalid escrow amount");
            }

            // 3. Calculate the financial outcome.
            const platformFee = resolution === "FORCED_RELEASED"
                ? Math.round(escrow.amount * 0.05 * 100) / 100
                : 0;

            const artisanPayout = escrow.amount - platformFee;

            // 4. Update the recipient's wallet.
            if (resolution === "REFUNDED") {

                const clientWallet = await Wallet.findOneAndUpdate(
                    { user: escrow.client },
                    {
                        $inc: {
                            balance: escrow.amount
                        }
                    },
                    {
                        new: true,
                        session,
                        runValidators: true
                    }
                );

                if (!clientWallet) {
                    throw new Error("Client wallet not found for refund");
                }

            } else if (resolution === "FORCED_RELEASED") {

                const artisanWallet = await Wallet.findOneAndUpdate(
                    { user: escrow.artisan },
                    {
                        $inc: {
                            balance: artisanPayout
                        }
                    },
                    {
                        new: true,
                        session,
                        runValidators: true
                    }
                );

                if (!artisanWallet) {
                    throw new Error("Artisan wallet not found for payout");
                }
            }

            // 5. Update the platform wallet.
            const platformUpdate = {
                $inc: {
                    escrowBalance: -escrow.amount
                }
            };

            if (resolution === "FORCED_RELEASED") {
                platformUpdate.$inc.balance = platformFee;
                platformUpdate.$inc.totalFees = platformFee;
            }

            const platformWallet = await PlatformWallet.findOneAndUpdate(
                {
                    key: "main",
                    escrowBalance: { $gte: escrow.amount }
                },
                platformUpdate,
                {
                    new: true,
                    session
                }
            );

            if (!platformWallet) {
                throw new Error(
                    "Platform wallet not found or insufficient escrow balance."
                );
            }

            // 6. Record the financial transaction.
            const transactionReference = (prefix) =>
                `${prefix}-${crypto.randomBytes(6)
                    .toString("hex")
                    .toUpperCase()}`;

            if (resolution === "REFUNDED") {

                // Record the money returned to the client.
                await Transaction.create(
                    [{
                        user: escrow.client,
                        job: escrow.job,
                        amount: escrow.amount,
                        type: "escrow_refund",
                        status: "successful",
                        reference: transactionReference("REF"),
                        description: "Escrow refunded following admin dispute resolution"
                    }],

                    {
                        session,
                        ordered: true
                    }
                );

            } else if (resolution === "FORCED_RELEASED") {

                await Transaction.create(
                [
                    {
                        user: escrow.artisan,
                        job: escrow.job,
                        amount: artisanPayout,
                        type: "job_payment_release",
                        status: "successful",
                        reference: transactionReference("PAY"),
                        description: "Artisan payout after admin dispute resolution"
                    },
                    {
                        job: escrow.job,
                        amount: platformFee,
                        type: "platform_fee",
                        status: "successful",
                        reference: transactionReference("FEE"),
                        description: "Platform fee from admin dispute resolution"
                    }
                ],
                {
                    session,
                    ordered: true
                }
            );
        }

            // 7. Update the escrow lifecycle.
            escrow.escrowStatus = resolution;
            escrow.platformFee = platformFee;
            escrow.resolvedBy = adminId;

            escrow.disputeReason =
                `${escrow.disputeReason || ""} [Resolved by Admin]`.trim();

            await escrow.save({ session });

            resolvedEscrow = escrow;
        });

        // 8. Respond only after the transaction commits.
        return res.status(200).json({
            success: true,
            message: `Dispute successfully resolved. Funds have been ${resolution}.`,
            escrow: resolvedEscrow
        });

    } catch (error) {

        if (session.inTransaction()) {
            await session.abortTransaction();
        }

        if (error.statusCode && error.statusCode < 500) {
            console.warn("Dispute resolution rejected:", error.message);
        } else {
            console.error("Unexpected dispute resolution error:", error);
        }

        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.message
        });

    } finally {
        await session.endSession();
    }
};