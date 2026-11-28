const ArtisanProfile = require("../models/ArtisanProfile");
const {
    recalculateArtisanTier
} = require("./artisanTierService");

/**
 * Calculate the platform fee consistently across all customer-authorized
 * escrow release paths. All amounts are rounded to two decimal places.
 */
const calculatePlatformFee = (amount) => {
    return Math.round(amount * 0.05 * 100) / 100;
};

const sameId = (first, second) => {
    return Boolean(first && second) &&
        first.toString() === second.toString();
};

/**
 * Mark a job as verified Craftad work after a valid customer-authorized
 * payout has been recorded.
 *
 * IMPORTANT:
 * This function must run inside the same MongoDB transaction as the
 * escrow release, wallet credit and payout transaction.
 */
const markJobAsVerifiedWork = async ({
                                         job,
                                         escrow,
                                         artisanProfile,
                                         payoutTransaction,
                                         session
                                     }) => {
    if (!session || !session.inTransaction()) {
        throw new Error(
            "Verified work must be recorded inside an active transaction."
        );
    }

    if (!job || !escrow || !artisanProfile || !payoutTransaction) {
        throw new Error("Missing information required to verify completed work.");
    }

    // 1. The escrow must represent actual customer payment.
    if (escrow.paymentStatus !== "paid") {
        throw new Error("Cannot verify work without a successfully paid escrow.");
    }

    // 2. The escrow must have been released.
    if (escrow.escrowStatus !== "RELEASED") {
        throw new Error("Cannot verify work before escrow has been released.");
    }

    // 3. Confirm the customer relationship.
    if (!sameId(job.customer, escrow.client)) {
        throw new Error("Escrow customer does not match the job customer.");
    }

    // 4. Confirm the assigned artisan profile.
    if (!sameId(job.assignedArtisan, artisanProfile._id)) {
        throw new Error("Artisan profile does not match the assigned artisan.");
    }

    // 5. Confirm the artisan user relationship.
    if (!sameId(artisanProfile.user, escrow.artisan)) {
        throw new Error("Escrow artisan does not match the assigned artisan.");
    }

    // 6. Confirm a successful payout transaction exists for this job.
    if (
        payoutTransaction.type !== "job_payment_release" ||
        payoutTransaction.status !== "successful" ||
        !sameId(payoutTransaction.job, job._id) ||
        !sameId(payoutTransaction.user, artisanProfile.user)
    ) {
        throw new Error("A valid successful artisan payout was not recorded.");
    }

    const expectedFee = calculatePlatformFee(escrow.amount);
    const expectedPayout = Math.round(
        (escrow.amount - expectedFee) * 100
    ) / 100;

    const actualPayout = Math.round(
        payoutTransaction.amount * 100
    ) / 100;

    if (actualPayout !== expectedPayout) {
        throw new Error("Artisan payout amount does not match the escrow calculation.");
    }

    // 7. Prevent duplicate verified-work counting.
    if (job.verifiedWork?.isVerified === true) {
        throw new Error("This job has already been recorded as verified work.");
    }

    // 8. Record the verification evidence on the job.
    job.verifiedWork = {
        isVerified: true,
        verifiedAt: new Date(),
        escrow: escrow._id,
        payoutTransaction: payoutTransaction._id
    };

    await job.save({ session });

    // 9. Recalculate the artisan's performance metrics and tier.
    // This reads the verified job record we just saved and runs
    // inside the same transaction as the escrow release.
    const updatedProfile = await recalculateArtisanTier({
        artisanUserId: artisanProfile.user,
        session
    });

    if (!updatedProfile) {
        throw new Error(
            "Unable to recalculate the artisan's performance metrics."
        );
    }

    return updatedProfile;
};

module.exports = {
    calculatePlatformFee,
    markJobAsVerifiedWork
};
