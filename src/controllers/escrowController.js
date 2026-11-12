const mongoose = require("mongoose");
const Escrow = require("../models/Escrow");
const Job = require("../models/Job");
const Wallet = require("../models/Wallet");
const Application = require("../models/Application");
const PlatformWallet = require("../models/PlatformWallet");
const Transaction = require("../models/Transaction");
const crypto = require("crypto");


exports.releaseEscrow = async (req, res) => {
    const session = await mongoose.startSession();

    try {
        const clientId = req.user?._id || req.user?.id || req.user?.userId;
        const escrowId = req.params.id;

        if (!clientId) {
            const error = new Error("Unauthorized");
            error.statusCode = 401;
            throw error;
        }

        await session.withTransaction(async () => {
            // 1. Find the escrow
            const escrow = await Escrow.findById(escrowId).session(session);

            if (!escrow) {
                const error = new Error("Escrow record not found");
                error.statusCode = 404;
                throw error;
            }

            // 2. Authorization
            if (escrow.client.toString() !== clientId.toString()) {
                const error = new Error(
                    "Only the client can release these funds."
                );
                error.statusCode = 403;
                throw error;
            }

            // 3. Check escrow state
            if (escrow.escrowStatus !== "HELD") {
                const error = new Error(
                    `Cannot release escrow. Current status is ${escrow.escrowStatus}, expected HELD.`
                );
                error.statusCode = 409;
                throw error;
            }

            // 4. Find associated job
            const job = await Job.findById(escrow.job).session(session);

            if (!job) {
                throw new Error("Associated job not found");
            }

            // 5. Calculate the 5% platform fee
            const platformFee = Math.round(
                escrow.amount * 0.05 * 100
            ) / 100;

            const artisanPayout = escrow.amount - platformFee;

            // 6. Update escrow state
            escrow.escrowStatus = "RELEASED";
            escrow.platformFee = platformFee;

            await escrow.save({ session });

            // 7. Credit artisan wallet
            const artisanWallet = await Wallet.findOneAndUpdate(
                { user: escrow.artisan },
                {
                    $inc: {
                        balance: artisanPayout
                    }
                },
                {
                    new: true,
                    session
                }
            );

            if (!artisanWallet) {
                throw new Error("Artisan wallet not found for payout");
            }

            // 8. Update platform treasury
            // The condition prevents the escrow balance from becoming negative.
            const platformWallet = await PlatformWallet.findOneAndUpdate(
                {
                    key: "main",
                    escrowBalance: { $gte: escrow.amount }
                },
                {
                    $inc: {
                        escrowBalance: -escrow.amount,
                        totalFees: platformFee
                    }
                },
                {
                    new: true,
                    session
                }
            );

            if (!platformWallet) {
                throw new Error(
                    "Platform wallet not found or insufficient escrow balance"
                );
            }

            // 9. Record artisan payout
            const payoutRef = `PAY-${crypto.randomBytes(6)
                .toString("hex")
                .toUpperCase()}`;

            // 10. Record platform fee
            const feeRef = `FEE-${crypto.randomBytes(6)
                .toString("hex")
                .toUpperCase()}`;

            await Transaction.create(
                [
                    {
                        user: escrow.artisan,
                        job: job._id,
                        amount: artisanPayout,
                        type: "job_payment_release",
                        status: "successful",
                        reference: payoutRef,
                        description: "Artisan payout after 5% platform fee"
                    },
                    {
                        job: job._id,
                        amount: platformFee,
                        type: "platform_fee",
                        status: "successful",
                        reference: feeRef,
                        description: "5% platform fee from escrow release"
                    }
                ],
                {
                    session,
                    ordered: true
                }
            );

            // 11. Update job status
            job.status = "completed";
            await job.save({ session });
        });

        return res.status(200).json({
            success: true,
            message: "Escrow released successfully. Funds transferred to artisan wallet."
        });

    } catch (error) {
        if (session.inTransaction()) {
            await session.abortTransaction();
        }

        if (error.statusCode && error.statusCode < 500) {
            console.warn("Escrow release rejected:", error.message);
        } else {
            console.error("Unexpected escrow release error:", error);
        }

        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.statusCode
                ? error.message
                : "Internal server error during escrow release"
        });

    } finally {
        await session.endSession();
    }
};

exports.raiseDispute = async (req, res) => {
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
        const clientId = req.user._id || req.user.id || req.user.userId;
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

        return res.status(statusCode).json({
            success: false,
            message: error.message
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
                platformUpdate.$inc.totalFees = platformFee;
            }

            const platformWallet = await PlatformWallet.findOneAndUpdate(
                { key: "main" },
                platformUpdate,
                {
                    new: true,
                    session
                }
            );

            if (!platformWallet) {
                throw new Error("Platform wallet not found");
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

                // Record the artisan's actual payout.
                await Transaction.create(
                    [{
                        user: escrow.artisan,
                        job: escrow.job,
                        amount: artisanPayout,
                        type: "job_payment_release",
                        status: "successful",
                        reference: transactionReference("PAY"),
                        description: "Artisan payout following admin dispute resolution"
                    }],
                    { session }
                );

                // Record the platform's fee separately.
                await Transaction.create(
                    [{
                        job: escrow.job,
                        amount: platformFee,
                        type: "platform_fee",
                        status: "successful",
                        reference: transactionReference("FEE"),
                        description: "5% platform fee from forced escrow release"
                    }],
                    {
                        session,
                        ordered: true }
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

exports.fundEscrow = async (req, res) => {
    let session;

    try {
        // 1. Get the authenticated customer and requested job.
        const clientId = req.user._id || req.user.id || req.user.userId;
        const { jobId } = req.params;

        if (!mongoose.isValidObjectId(clientId) || !mongoose.isValidObjectId(jobId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid customer or job ID"
            });
        }

        const clientObjectId = new mongoose.Types.ObjectId(clientId);

        // 2. Start a session. withTransaction manages transaction retries.
        session = await mongoose.startSession();

        let fundedEscrow;

        await session.withTransaction(async () => {
            // 3. Find the job inside this transaction.
            const job = await Job.findById(jobId).session(session);

            if (!job) {
                const error = new Error("Job not found");
                error.statusCode = 404;
                throw error;
            }

            if (job.customer.toString() !== clientObjectId.toString()) {
                const error = new Error("Only the job owner can fund escrow");
                error.statusCode = 403;
                throw error;
            }

            if (!["open", "assigned"].includes(job.status)) {
                const error = new Error(
                    `Cannot fund escrow for a job with status: ${job.status}`
                );
                error.statusCode = 409;
                throw error;
            }

            // 4. Find the accepted application.
            const application = await Application.findOne({
                job: jobId,
                status: "accepted"
            }).session(session);

            if (!application) {
                const error = new Error("No accepted application found for this job");
                error.statusCode = 409;
                throw error;
            }

            // 5. Determine and validate the agreed funding amount.
            const amount = application.proposedPrice || job.budget;

            if (!Number.isFinite(amount) || amount <= 0) {
                const error = new Error("Invalid job funding amount");
                error.statusCode = 400;
                throw error;
            }

            // 6. Check whether this job already has an escrow.
            const existingEscrow = await Escrow.findOne({
                job: jobId
            }).session(session);

            if (existingEscrow) {
                const error = new Error("Escrow has already been funded for this job");
                error.statusCode = 409;
                throw error;
            }

            // 7. Atomically debit the customer wallet.
            // MongoDB only subtracts the amount if the balance is sufficient.
            const customerWallet = await Wallet.findOneAndUpdate(
                {
                    user: clientObjectId,
                    balance: { $gte: amount }
                },
                {
                    $inc: { balance: -amount }
                },
                {
                    new: true,
                    session,
                    runValidators: true
                }
            );

            if (!customerWallet) {
                const walletExists = await Wallet.exists({
                    user: clientObjectId
                }).session(session);

                if (!walletExists) {
                    const error = new Error("Customer wallet not found");
                    error.statusCode = 404;
                    throw error;
                }

                const error = new Error("Insufficient wallet balance to fund escrow");
                error.statusCode = 409;
                throw error;
            }

            // 8. Create the escrow record.
            const escrowReference = `ESC-${crypto.randomBytes(6)
                .toString("hex")
                .toUpperCase()}`;

            const [escrow] = await Escrow.create(
                [{
                    job: jobId,
                    client: clientObjectId,
                    artisan: application.artisan,
                    amount,
                    reference: escrowReference,
                    paymentStatus: "paid",
                    escrowStatus: "HELD"
                }],
                { session }
            );

            // 9. Move the amount into the platform's held escrow balance.
            await PlatformWallet.findOneAndUpdate(
                { key: "main" },
                {
                    $inc: { escrowBalance: amount },
                    $setOnInsert: { key: "main" }
                },
                {
                    upsert: true,
                    new: true,
                    session
                }
            );

            // 10. Record the funding in the transaction ledger.
            const transactionReference = `ESC-${crypto.randomBytes(6)
                .toString("hex")
                .toUpperCase()}`;

            await Transaction.create(
                [{
                    user: clientObjectId,
                    job: job._id,
                    amount,
                    type: "escrow_funded",
                    status: "successful",
                    reference: transactionReference,
                    description: `Escrow funded for job: ${job.title}`
                }],
                { session }
            );

            // 11. Update the job status.
            job.status = "assigned";
            await job.save({ session });

            fundedEscrow = escrow;
        });

        // The transaction has committed successfully before we respond.
        return res.status(200).json({
            success: true,
            message: "Escrow funded successfully",
            escrow: fundedEscrow
        });

    } catch (error) {
        if (error.statusCode && error.statusCode < 500) {
            console.warn("Funding request rejected:", error.message);
        } else {
            console.error("Unexpected escrow funding error:", error);
        }

        // A duplicate-key error can occur if concurrent requests
        // attempt to create an escrow for the same job.
        if (error.code === 11000) {
            return res.status(409).json({
                success: false,
                message: "Escrow has already been funded for this job"
            });
        }

        const statusCode = error.statusCode || 500;

        return res.status(statusCode).json({
            success: false,
            message: statusCode === 500
                ? "Internal server error while funding escrow"
                : error.message
        });

    } finally {
        if (session) {
            await session.endSession();
        }
    }
};