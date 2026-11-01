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
    session.startTransaction();

    try {
        const clientId = req.user._id || req.user.id || req.user.userId;
        const escrowId = req.params.id;

        // 1. Find and atomically lock the escrow record
        const escrow = await Escrow.findOne({ _id: escrowId, escrowStatus: "HELD" }).session(session);
        if (!escrow) {
            return res.status(404).json({
                success: false,
                message: "Escrow record not found or already released/refunded."
            });
        }

        // 2. Authorization
        if (escrow.client.toString() !== clientId.toString()) {
            await session.abortTransaction();
            return res.status(403).json({
                success: false,
                message: "Unauthorized: Only the client can release these funds."
            });
        }

        // 3. Find the associated Job
        const job = await Job.findById(escrow.job).session(session);
        if (!job) {
            throw new Error("Associated job not found");
        }

        // 4. Calculate the 5% Platform Fee
        const platformFee = escrow.amount * 0.05;
        const artisanPayout = escrow.amount - platformFee;

        // Update Escrow State & record the fee taken
        escrow.escrowStatus = "RELEASED";
        escrow.platformFee = platformFee;
        await escrow.save({ session });

        // 5. Credit the Artisan's Wallet (Payout minus fee)
        const artisanWallet = await Wallet.findOneAndUpdate(
            { user: escrow.artisan },
            { $inc: { balance: artisanPayout } },
            { new: true, session }
        );

        if (!artisanWallet) {
            throw new Error("Artisan wallet not found for payout");
        }

        // 6. Double-Entry: Update Platform Treasury
        await PlatformWallet.findOneAndUpdate(
            { key: "main" },
            {
                $inc: {
                    escrowBalance: -escrow.amount, // The full amount leaves the locked escrow bucket
                    totalFees: platformFee         // The 5% cut drops into the revenue bucket
                }
            },
            { session }
        );

        // 7. Create Payout Transaction Ledger for Artisan
        const payoutRef = `PAY-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
        await Transaction.create([{
            user: escrow.artisan,
            job: job._id,
            amount: artisanPayout, // Only log the actual money they received
            type: "job_payment_release",
            status: "successful",
            reference: payoutRef,
            description: `Payout released (5% platform fee deducted)`
        }], { session });
        // 8. Update Job Status to Completed
        job.status = "completed";
        await job.save({ session });

        // 9. Commit Transaction
        await session.commitTransaction();

        return res.status(200).json({
            success: true,
            message: "Escrow released successfully. Funds transferred to artisan wallet."
        });

    } catch (error) {
        if (session.inTransaction()) await session.abortTransaction();
        console.error("Error releasing escrow:", error.message);
        return res.status(500).json({
            success: false,
            message: "Internal server error during escrow release"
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
    session.startTransaction();

    try {
        const adminId = req.admin._id;
        const escrowId = req.params.id;
        const { resolution } = req.body;

        // 1. Strict Payload Validation: Accept ONLY these two exact strings
        const validResolutions = ["REFUNDED", "FORCED_RELEASED"];
        if (!validResolutions.includes(resolution)) {
            throw new Error('Validation Error: resolution must be exactly "REFUNDED" or "FORCED_RELEASED"');
        }

        // 2. Find the escrow record
        const escrow = await Escrow.findById(escrowId).session(session);
        if (!escrow) {
            throw new Error("Escrow record not found");
        }

        // 3. State Validation: You can ONLY resolve an escrow that is actively DISPUTED
        if (escrow.escrowStatus !== "DISPUTED") {
            throw new Error(`Cannot resolve escrow. Current status is ${escrow.escrowStatus}, expected DISPUTED.`);
        }

        // 4. Execute the Verdict & Move the Money!
        escrow.escrowStatus = resolution;
        escrow.resolvedBy = adminId;
        escrow.disputeReason = escrow.disputeReason + ` [Resolved by Admin]`;

        if (resolution === "REFUNDED") {
            // Give money back to the client
            await Wallet.findOneAndUpdate(
                { user: escrow.client },
                { $inc: { balance: escrow.amount } },
                { session }
            );
        } else if (resolution === "FORCED_RELEASED") {
            // Give money to the artisan (ignoring platform fee for now to keep it simple, or apply it here)
            await Wallet.findOneAndUpdate(
                { user: escrow.artisan },
                { $inc: { balance: escrow.amount } },
                { session }
            );
        }

        // Deduct from locked platform escrow either way, because the funds are no longer "HELD"
        await PlatformWallet.findOneAndUpdate(
            { key: "main" },
            { $inc: { escrowBalance: -escrow.amount } },
            { session }
        );

        await escrow.save({ session });
        await session.commitTransaction();

        return res.status(200).json({
            success: true,
            message: `Dispute successfully resolved. Funds have been ${resolution}.`,
            escrow
        });

    } catch (error) {
        await session.abortTransaction();

        // 400 for bad input/state, 500 for actual server crashes
        const statusCode = error.message.includes("Validation") || error.message.includes("Cannot resolve") ? 400 : 500;

        return res.status(statusCode).json({
            success: false,
            message: error.message
        });
    } finally {
        session.endSession();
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