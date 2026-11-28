
const ArtisanVerification = require("../models/ArtisanVerification");
const mongoose = require("mongoose");
const User = require("../models/User");
const {generateVerificationDocumentUrl} = require("../services/artisanVerificationService");

// @desc    Get identity verification submissions awaiting review
// @route   GET /api/admin/verification
const getVerificationQueue = async (req, res, next) => {
    try {
        const verifications = await ArtisanVerification.find({
            status: { $in: ["pending", "under_review"] }
        })
            .select("artisan status documentType submittedAt createdAt")
            .populate("artisan", "fullName email")
            .sort({ submittedAt: 1 })
            .limit(50)
            .lean();

        return res.status(200).json({
            success: true,
            count: verifications.length,
            verifications
        });
    } catch (error) {
        return next(error);
    }
};

// @desc    Retrieve a private identity document for admin review
// @route   GET /api/admin/verification/:artisanId/document
const getVerificationDocument = async (req, res, next) => {
    try {
        const { artisanId } = req.params;

        let verification = await ArtisanVerification.findOne({
            artisan: artisanId
        }).select("artisan status document");

        if (!verification || !verification.document) {
            return res.status(404).json({
                success: false,
                message: "Verification document not found."
            });
        }

        // Only submissions awaiting review can be opened.
        if (!["pending", "under_review"].includes(verification.status)) {
            return res.status(409).json({
                success: false,
                message: "This submission is not awaiting review."
            });
        }

        // The first admin to open a pending submission moves it
        // into the under_review state.
        if (verification.status === "pending") {
            verification = await ArtisanVerification.findOneAndUpdate(
                {
                    _id: verification._id,
                    status: "pending"
                },
                {
                    $set: { status: "under_review" }
                },
                {
                    new: true,
                    runValidators: true
                }
            ).select("artisan status document");

            // Another admin may have changed the status concurrently.
            if (!verification) {
                return res.status(409).json({
                    success: false,
                    message: "This submission has changed. Refresh the verification queue."
                });
            }
        }

        const documentUrl = generateVerificationDocumentUrl(
            verification.document
        );

        return res.status(200).json({
            success: true,
            document: {
                url: documentUrl,
                expiresInSeconds: 300
            }
        });
    } catch (error) {
        return next(error);
    }
};

const approveVerification = async (req, res, next) => {
    let session = null;

    try {
        const { artisanId } = req.params;

        if (!mongoose.Types.ObjectId.isValid(artisanId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid artisan ID."
            });
        }

        session = await mongoose.startSession();

        let responseData;

        await session.withTransaction(async () => {
            const verification = await ArtisanVerification.findOneAndUpdate(
                {
                    artisan: artisanId,
                    status: "under_review"
                },
                {
                    $set: {
                        status: "approved",
                        reviewedAt: new Date(),
                        reviewedBy: req.admin._id,
                        rejectionReason: null
                    }
                },
                {
                    new: true,
                    runValidators: true,
                    session
                }
            );

            if (!verification) {
                const error = new Error(
                    "Verification submission not found or no longer awaiting review."
                );
                error.statusCode = 409;
                throw error;
            }

            const artisan = await User.findOneAndUpdate(
                {
                    _id: artisanId,
                    role: "artisan"
                },
                {
                    $set: { isVerified: true }
                },
                {
                    new: true,
                    session
                }
            );

            if (!artisan) {
                const error = new Error("Artisan account not found.");
                error.statusCode = 404;
                throw error;
            }
            responseData = {
                artisanId: artisan._id,
                status: verification.status,
                reviewedAt: verification.reviewedAt,
                reviewedBy: verification.reviewedBy
            };
        });

        return res.status(200).json({
            success: true,
            message: "Artisan identity verification approved successfully.",
            verification: responseData
        });
    } catch (error) {
        return next(error);
    } finally {
        if (session) {
            await session.endSession();
        }
    }
};

const rejectVerification = async (req, res, next) => {
    let session = null;

    try {
        const { artisanId } = req.params;
        const rejectionReason =
            typeof req.body.rejectionReason === "string"
                ? req.body.rejectionReason.trim()
                : "";

        if (!mongoose.Types.ObjectId.isValid(artisanId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid artisan ID."
            });
        }

        if (!rejectionReason || rejectionReason.length > 1000) {
            return res.status(400).json({
                success: false,
                message: "A rejection reason is required and must not exceed 1000 characters."
            });
        }

        session = await mongoose.startSession();

        let responseData;

        await session.withTransaction(async () => {
            const verification = await ArtisanVerification.findOneAndUpdate(
                {
                    artisan: artisanId,
                    status: "under_review"
                },
                {
                    $set: {
                        status: "rejected",
                        reviewedAt: new Date(),
                        reviewedBy: req.admin._id,
                        rejectionReason
                    }
                },
                {
                    new: true,
                    runValidators: true,
                    session
                }
            );

            if (!verification) {
                const error = new Error(
                    "Verification submission not found or no longer awaiting review."
                );
                error.statusCode = 409;
                throw error;
            }

            const artisan = await User.findOneAndUpdate(
                {
                    _id: artisanId,
                    role: "artisan"
                },
                {
                    $set: { isVerified: false }
                },
                {
                    new: true,
                    session
                }
            );

            if (!artisan) {
                const error = new Error("Artisan account not found.");
                error.statusCode = 404;
                throw error;
            }
            responseData = {
                artisanId: artisan._id,
                status: verification.status,
                reviewedAt: verification.reviewedAt,
                reviewedBy: verification.reviewedBy,
                rejectionReason: verification.rejectionReason
            };
        });

        return res.status(200).json({
            success: true,
            message: "Artisan identity verification rejected.",
            verification: responseData
        });
    } catch (error) {
        return next(error);
    } finally {
        if (session) {
            await session.endSession();
        }
    }
};


module.exports = {
    getVerificationQueue,
    getVerificationDocument,
    approveVerification,
    rejectVerification
};
