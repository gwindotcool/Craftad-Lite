const mongoose = require("mongoose");
const Review = require("../models/Review");
const Job = require("../models/Job");
const ArtisanProfile = require("../models/ArtisanProfile");
const {recalculateArtisanTier} = require("../services/artisanTierService");

exports.createReview = async (req, res) => {
    const userId = req.user.id;
    const { jobId } = req.params;
    const { rating, comment } = req.body;

    // Validate rating before opening a database transaction.
    if (rating === undefined || rating === null) {
        return res.status(400).json({
            success: false,
            message: "Rating is required"
        });
    }

    if (
        typeof rating !== "number" ||
        !Number.isInteger(rating) ||
        rating < 1 ||
        rating > 5
    ) {
        return res.status(400).json({
            success: false,
            message: "Rating must be an integer between 1 and 5"
        });
    }

    // ObjectIds must be valid 24-character hexadecimal strings.
    if (!/^[0-9a-fA-F]{24}$/.test(jobId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid job ID"
        });
    }

    let session;

    try {
        session = await mongoose.startSession();
        session.startTransaction();

        // 1. Find the job.
        const job = await Job.findById(jobId).session(session);

        if (!job) {
            await session.abortTransaction();

            return res.status(404).json({
                success: false,
                message: "Job not found"
            });
        }

        // 2. Verify customer ownership.
        if (job.customer.toString() !== userId.toString()) {
            await session.abortTransaction();

            return res.status(403).json({
                success: false,
                message: "You are not allowed to review this job"
            });
        }

        // 3. Verify that the job has been confirmed or paid.
        if (!["customer_confirmed", "paid"].includes(job.status)) {
            await session.abortTransaction();

            return res.status(400).json({
                success: false,
                message: "Job must be confirmed before leaving a review"
            });
        }

// 4. Verify that this job has a genuine, customer-authorized payout.
        if (
            job.verifiedWork?.isVerified !== true ||
            !job.verifiedWork?.escrow ||
            !job.verifiedWork?.payoutTransaction
        ) {
            await session.abortTransaction();

            return res.status(400).json({
                success: false,
                message: "This job must have a verified payout before leaving a review"
            });
        }

        // 4. Verify that an artisan was assigned.
        if (!job.assignedArtisan) {
            await session.abortTransaction();

            return res.status(400).json({
                success: false,
                message: "No artisan was assigned to this job"
            });
        }

        // 5. Prevent duplicate reviews.
        const existingReview = await Review.findOne({
            job: jobId
        }).session(session);

        if (existingReview) {
            await session.abortTransaction();

            return res.status(400).json({
                success: false,
                message: "You have already reviewed this job"
            });
        }

        // 6. Find the assigned artisan profile.
        const artisanProfile = await ArtisanProfile.findById(
            job.assignedArtisan
        ).session(session);

        if (!artisanProfile) {
            await session.abortTransaction();

            return res.status(404).json({
                success: false,
                message: "Assigned artisan profile not found"
            });
        }

        // 7. Create the review.
        const review = await Review.create(
            [{
                customer: userId,
                artisan: artisanProfile.user,
                job: jobId,
                rating,
                comment
            }],
            { session }
        );

        // 8. Recalculate actual review metrics and artisan tier.
// The newly created review is visible inside this transaction.
        const updatedProfile = await recalculateArtisanTier({
            artisanUserId: artisanProfile.user,
            session
        });

        if (!updatedProfile) {
            throw new Error(
                "Unable to recalculate artisan performance and tier."
            );
        }

        // 9. Commit the review and rating update together.
        await session.commitTransaction();

        return res.status(201).json({
            success: true,
            message: "Review created successfully",
            review: review[0]
        });

    } catch (error) {
        if (session && session.inTransaction()) {
            await session.abortTransaction();
        }

        // A duplicate-key error can occur if simultaneous requests
        // attempt to review the same job.
        if (error.code === 11000) {
            return res.status(400).json({
                success: false,
                message: "You have already reviewed this job"
            });
        }

        console.error("Create review error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });

    } finally {
        if (session) {
            await session.endSession();
        }
    }
};
