
const mongoose = require("mongoose");
const crypto = require("crypto");

const Escrow = require("../models/Escrow");
const Job = require("../models/Job");
const Wallet = require("../models/Wallet");
const PlatformWallet = require("../models/PlatformWallet");
const Transaction = require("../models/Transaction");
const ArtisanProfile = require("../models/ArtisanProfile");

const {
    calculatePlatformFee,
    markJobAsVerifiedWork
} = require("./verifiedWorkService");

const createError = (message, statusCode = 400) => {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
};

const generateReference = (prefix) => {
    return `${prefix}-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
};

/**
 * Shared financial operation for both customer-authorized
 * escrow release endpoints.
 *
 * Supply either jobId or escrowId, together with clientId.
 */
const releaseJobEscrow = async ({ clientId, jobId, escrowId }) => {
    if (!clientId) {
        throw createError("Authentication required.", 401);
    }

    if (!jobId && !escrowId) {
        throw createError("A job ID or escrow ID is required.");
    }

    const session = await mongoose.startSession();

    let result;

    try {
        await session.withTransaction(async () => {
            // 1. Find the escrow record.
            const escrowQuery = escrowId
                ? { _id: escrowId }
                : { job: jobId };

            const escrow = await Escrow.findOne(escrowQuery).session(session);

            if (!escrow) {
                throw createError("Escrow record not found.", 404);
            }

            // 2. Confirm that this customer owns the escrow.
            if (escrow.client.toString() !== clientId.toString()) {
                throw createError(
                    "Only the customer who funded this escrow can release it.",
                    403
                );
            }

            // 3. Confirm the escrow belongs to the requested job, if supplied.
            if (
                jobId &&
                escrow.job.toString() !== jobId.toString()
            ) {
                throw createError("Escrow does not belong to this job.", 409);
            }

            // 4. Prevent duplicate releases and disputed escrow releases.
            if (escrow.escrowStatus !== "HELD") {
                throw createError(
                    `Cannot release escrow. Current status is ${escrow.escrowStatus}, expected HELD.`,
                    409
                );
            }

            if (escrow.paymentStatus !== "paid") {
                throw createError(
                    "This escrow has not been successfully funded.",
                    409
                );
            }

            // 5. Load and validate the associated job.
            const job = await Job.findById(escrow.job).session(session);

            if (!job) {
                throw createError("Associated job not found.", 404);
            }

            if (job.customer.toString() !== escrow.client.toString()) {
                throw createError(
                    "Escrow customer does not match the job customer.",
                    409
                );
            }

            if (job.status !== "completed") {
                throw createError(
                    "The artisan must mark the job completed before payment release.",
                    409
                );
            }

            if (!job.assignedArtisan) {
                throw createError("This job has no assigned artisan.", 409);
            }

            // 6. Validate the assigned artisan.
            const artisanProfile = await ArtisanProfile.findById(
                job.assignedArtisan
            ).session(session);

            if (!artisanProfile) {
                throw createError("Assigned artisan profile not found.", 404);
            }

            if (
                artisanProfile.user.toString() !== escrow.artisan.toString()
            ) {
                throw createError(
                    "Escrow artisan does not match the assigned artisan.",
                    409
                );
            }

            // 7. Calculate the financial split using the escrow amount.
            const escrowAmount = escrow.amount;
            const platformFee = calculatePlatformFee(escrowAmount);
            const artisanPayout = Math.round(
                (escrowAmount - platformFee) * 100
            ) / 100;

            // 8. Credit the artisan's wallet.
            const artisanWallet = await Wallet.findOneAndUpdate(
                { user: escrow.artisan },
                { $inc: { balance: artisanPayout } },
                { new: true, session }
            );

            if (!artisanWallet) {
                throw createError("Artisan wallet not found. Payout aborted.");
            }

            // 9. Update platform funds.
            // The conditional filter prevents a negative escrow balance.
            const platformWallet = await PlatformWallet.findOneAndUpdate(
                {
                    key: "main",
                    escrowBalance: { $gte: escrowAmount }
                },
                {
                    $inc: {
                        escrowBalance: -escrowAmount,
                        balance: platformFee,
                        totalFees: platformFee
                    }
                },
                { new: true, session }
            );

            if (!platformWallet) {
                throw createError(
                    "Platform wallet not found or insufficient escrow balance.",
                    409
                );
            }


// 10. Record both financial ledger entries.
            const [payoutTransaction] = await Transaction.create(
                [
                    {
                        user: escrow.artisan,
                        job: job._id,
                        amount: artisanPayout,
                        type: "job_payment_release",
                        status: "successful",
                        reference: generateReference("PAY"),
                        description: `Payment received for completed job: ${job.title}`
                    },
                    {
                        // Platform revenue is not owned by the customer.
                        // The fee is already accounted for in PlatformWallet.
                        job: job._id,
                        amount: platformFee,
                        type: "platform_fee",
                        status: "successful",
                        reference: generateReference("FEE"),
                        description: `Platform fee collected for job: ${job.title}`
                    }
                ],
                { session, ordered: true }
            );


            // 11. Mark escrow as released.
            escrow.escrowStatus = "RELEASED";
            escrow.platformFee = platformFee;

            await escrow.save({ session });

            // 12. Customer approval means the job is now customer_confirmed.
            job.status = "customer_confirmed";
            await job.save({ session });

            // 13. Record verified work in this same transaction.
            await markJobAsVerifiedWork({
                job,
                escrow,
                artisanProfile,
                payoutTransaction,
                session
            });

            result = {
                jobId: job._id,
                jobTitle: job.title,
                escrowId: escrow._id,
                artisanUserId: escrow.artisan,
                escrowAmount,
                artisanPayout,
                platformFee
            };
        });

        return result;
    } finally {
        await session.endSession();
    }
};

module.exports = {
    releaseJobEscrow
};
