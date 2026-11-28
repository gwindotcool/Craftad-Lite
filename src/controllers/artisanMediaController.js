
const mongoose = require("mongoose");

const ArtisanProfile = require("../models/ArtisanProfile");
const ArtisanMedia = require("../models/ArtisanMedia");

const {
    uploadPortfolioImage,
    deletePortfolioImage
} = require("../services/artisanMediaService");

const MAX_PORTFOLIO_IMAGES = 10;

// Upload one portfolio image.
exports.uploadPortfolioImage = async (req, res) => {
    const artisanUserId = req.user.id;
    const caption =
        typeof req.body.caption === "string"
            ? req.body.caption.trim()
            : "";

    if (caption.length > 300) {
        return res.status(400).json({
            success: false,
            message: "Portfolio captions cannot exceed 300 characters."
        });
    }

    let reservedSlot = false;
    let uploadedImage = null;

    try {
        // Atomically reserve one of the artisan's ten portfolio slots.
        const profile = await ArtisanProfile.findOneAndUpdate(
            {
                user: artisanUserId,
                $or: [
                    { portfolioMediaCount: { $lt: MAX_PORTFOLIO_IMAGES } },
                    { portfolioMediaCount: { $exists: false } }
                ]
            },
            {
                $inc: { portfolioMediaCount: 1 }
            },
            {
                new: true
            }
        );

        if (!profile) {
            const existingProfile = await ArtisanProfile.exists({
                user: artisanUserId
            });

            if (!existingProfile) {
                return res.status(404).json({
                    success: false,
                    message: "Artisan profile not found."
                });
            }

            return res.status(400).json({
                success: false,
                message: "Your portfolio can contain a maximum of 10 images."
            });
        }

        reservedSlot = true;

        // Upload to the dedicated public portfolio folder.
        uploadedImage = await uploadPortfolioImage(req.file);

        // Save only the metadata in MongoDB.
        const media = await ArtisanMedia.create({
            artisan: artisanUserId,
            ...uploadedImage,
            caption,
            position: profile.portfolioMediaCount - 1
        });

        return res.status(201).json({
            success: true,
            message: "Portfolio image uploaded successfully.",
            media
        });

    } catch (error) {
        // If MongoDB fails after Cloudinary succeeds, remove the asset.
        if (uploadedImage) {
            try {
                await deletePortfolioImage(uploadedImage);
            } catch (cleanupError) {
                console.error(
                    "Portfolio upload cleanup failed:",
                    cleanupError
                );
            }
        }

        // Release the reserved slot if the upload or database save failed.
        if (reservedSlot) {
            try {
                await ArtisanProfile.updateOne(
                    { user: artisanUserId },
                    { $inc: { portfolioMediaCount: -1 } }
                );
            } catch (counterError) {
                console.error(
                    "Failed to release portfolio slot:",
                    counterError
                );
            }
        }

        console.error("Portfolio upload error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to upload portfolio image."
        });
    }
};



exports.deletePortfolioImage = async (req, res) => {
    const { mediaId } = req.params;
    const artisanUserId = req.user.id;

    if (!mongoose.Types.ObjectId.isValid(mediaId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid portfolio image ID."
        });
    }

    try {
        // Check that the image belongs to this artisan.
        const media = await ArtisanMedia.findOne({
            _id: mediaId,
            artisan: artisanUserId
        });

        if (!media) {
            return res.status(404).json({
                success: false,
                message: "Portfolio image not found."
            });
        }

        // Delete conditionally. Only one concurrent request can
        // successfully delete this database record.
        const deletion = await ArtisanMedia.deleteOne({
            _id: mediaId,
            artisan: artisanUserId
        });

        if (deletion.deletedCount === 0) {
            return res.status(404).json({
                success: false,
                message: "Portfolio image not found."
            });
        }

        // Decrement only after MongoDB confirms the deletion.
        await ArtisanProfile.updateOne(
            {
                user: artisanUserId,
                portfolioMediaCount: { $gt: 0 }
            },
            {
                $inc: { portfolioMediaCount: -1 }
            }
        );

        // Cloudinary cleanup is a separate operation.
        // A cleanup failure must not pretend the database deletion failed.
        let cleanupPending = false;

        try {
            await deletePortfolioImage(media);
        } catch (cleanupError) {
            cleanupPending = true;

            console.error(
                "Portfolio Cloudinary cleanup failed:",
                cleanupError
            );
        }

        return res.status(200).json({
            success: true,
            cleanupPending,
            message: cleanupPending
                ? "Portfolio image removed. Storage cleanup is pending."
                : "Portfolio image deleted successfully."
        });

    } catch (error) {
        console.error("Portfolio deletion error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to delete portfolio image."
        });
    }
};
// Retrieve the logged-in artisan's private portfolio.
exports.getMyPortfolio = async (req, res) => {
    const artisanUserId = req.user.id;

    try {
        const media = await ArtisanMedia.find({
            artisan: artisanUserId
        })
            .sort({ position: 1, uploadedAt: 1, _id: 1 })
            .select("_id url caption position uploadedAt")
            .lean();

        return res.status(200).json({
            success: true,
            media,
            count: media.length
        });
    } catch (error) {
        console.error("Portfolio retrieval error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve portfolio images."
        });
    }
};