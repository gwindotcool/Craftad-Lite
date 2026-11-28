
const mongoose = require("mongoose");

const User = require("../models/User");
const ArtisanVerification = require("../models/ArtisanVerification");

const {
    uploadVerificationDocument: uploadDocumentToCloudinary,
    deleteVerificationDocument
} = require("../services/artisanVerificationService");

const ALLOWED_DOCUMENT_TYPES = [
    "nin",
    "international_passport",
    "drivers_license",
    "voters_card"
];

const submitVerification = async (req, res, next) => {
    let uploadedDocument = null;
    let session = null;

    try {
        const artisanId = req.user.id;
        const { documentType } = req.body;

        if (!ALLOWED_DOCUMENT_TYPES.includes(documentType)) {
            return res.status(400).json({
                success: false,
                message: "Please select a valid identity document type."
            });
        }

        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: "Please upload an identity document."
            });
        }

        // Upload the document before starting the database transaction.
        // Cloudinary does not participate in MongoDB transactions.
        uploadedDocument = await uploadDocumentToCloudinary(req.file);

        session = await mongoose.startSession();

        let responseData;

        await session.withTransaction(async () => {
            const artisan = await User.findById(artisanId).session(session);

            if (!artisan || artisan.role !== "artisan") {
                const error = new Error("Artisan account not found.");
                error.statusCode = 404;
                throw error;
            }

            let verification = await ArtisanVerification.findOne({
                artisan: artisanId
            }).session(session);

            if (
                verification &&
                ["pending", "under_review", "approved"].includes(
                    verification.status
                )
            ) {
                const error = new Error(
                    verification.status === "approved"
                        ? "Your identity has already been verified."
                        : "Your identity verification is already awaiting review."
                );

                error.statusCode = 409;
                throw error;
            }

            if (!verification) {
                verification = new ArtisanVerification({
                    artisan: artisanId
                });
            } else if (
                verification.status === "rejected" &&
                verification.document
            ) {
                // Preserve the previously rejected submission.
                verification.submissionHistory.push({
                    documentType: verification.documentType,
                    document: verification.document,
                    submittedAt: verification.submittedAt,
                    reviewedAt: verification.reviewedAt,
                    reviewedBy: verification.reviewedBy,
                    decision: "rejected",
                    rejectionReason: verification.rejectionReason
                });
            }

            verification.status = "pending";
            verification.documentType = documentType;
            verification.document = uploadedDocument;
            verification.submittedAt = new Date();
            verification.reviewedAt = null;
            verification.reviewedBy = null;
            verification.rejectionReason = null;

            await verification.save({ session });

            // The new verification workflow is authoritative.
            // Submission never grants verified status.
            artisan.isVerified = false;
            await artisan.save({ session });

            responseData = {
                status: verification.status,
                documentType: verification.documentType,
                submittedAt: verification.submittedAt
            };
        });

        return res.status(201).json({
            success: true,
            message: "Identity document submitted successfully. Your verification is awaiting review.",
            verification: responseData
        });
    } catch (error) {
        // If MongoDB failed after Cloudinary upload, remove the new asset.
        if (uploadedDocument) {
            try {
                await deleteVerificationDocument(uploadedDocument);
            } catch (cleanupError) {
                console.error(
                    "Failed to clean up an uncommitted verification document:",
                    cleanupError.message
                );
            }
        }

        return next(error);
    } finally {
        if (session) {
            await session.endSession();
        }
    }
};
const getVerificationStatus = async (req, res, next) => {
    try {
        const artisanId = req.user.id;

        const verification = await ArtisanVerification.findOne({
            artisan: artisanId
        }).select(
            "status documentType submittedAt reviewedAt rejectionReason"
        );

        if (!verification) {
            return res.status(200).json({
                success: true,
                verification: {
                    status: "not_submitted",
                    documentType: null,
                    submittedAt: null,
                    reviewedAt: null,
                    rejectionReason: null
                }
            });
        }

        return res.status(200).json({
            success: true,
            verification: {
                status: verification.status,
                documentType: verification.documentType,
                submittedAt: verification.submittedAt,
                reviewedAt: verification.reviewedAt,
                rejectionReason: verification.rejectionReason
            }
        });
    } catch (error) {
        return next(error);
    }
};
module.exports = {
    submitVerification,
    getVerificationStatus
};
