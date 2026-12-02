const mongoose = require("mongoose");

const ArtisanProfile = require("../models/ArtisanProfile");
const ArtisanMedia = require("../models/ArtisanMedia");

const {
    uploadPortfolioImage,
    deletePortfolioImage,
    uploadProfilePhoto,
    deleteProfilePhoto,
    uploadCoverPhoto,
    deleteCoverPhoto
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
// Upload or replace the artisan's profile photo.
exports.uploadProfilePhoto = async (req, res) => {
    const artisanUserId = req.user.id;
    let uploadedPhoto = null;

    try {
        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: "Please select a profile photo."
            });
        }

        const profile = await ArtisanProfile.findOne({
            user: artisanUserId
        });

        if (!profile) {
            return res.status(404).json({
                success: false,
                message: "Create your artisan profile before uploading a photo."
            });
        }

        const oldPhoto = profile.profilePhoto?.publicId
            ? { ...profile.profilePhoto.toObject?.() || profile.profilePhoto }
            : null;

        uploadedPhoto = await uploadProfilePhoto(req.file);

        profile.profilePhoto = uploadedPhoto;
        await profile.save();

        let cleanupPending = false;

        if (oldPhoto?.publicId) {
            try {
                await deleteProfilePhoto(oldPhoto);
            } catch (cleanupError) {
                cleanupPending = true;
                console.error("Old profile photo cleanup failed:", cleanupError);
            }
        }

        return res.status(200).json({
            success: true,
            cleanupPending,
            message: cleanupPending
                ? "Profile photo updated. Old image cleanup is pending."
                : "Profile photo updated successfully.",
            profilePhoto: {
                url: profile.profilePhoto.url
            }
        });
    } catch (error) {
        if (uploadedPhoto) {
            try {
                await deleteProfilePhoto(uploadedPhoto);
            } catch (cleanupError) {
                console.error("New profile photo cleanup failed:", cleanupError);
            }
        }

        console.error("Profile photo upload error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to update your profile photo."
        });
    }
};

// Remove the artisan's profile photo.
exports.deleteProfilePhoto = async (req, res) => {
    const artisanUserId = req.user.id;

    try {
        const profile = await ArtisanProfile.findOne({
            user: artisanUserId
        });

        if (!profile) {
            return res.status(404).json({
                success: false,
                message: "Artisan profile not found."
            });
        }

        const oldPhoto = profile.profilePhoto?.publicId
            ? {
                publicId: profile.profilePhoto.publicId,
                url: profile.profilePhoto.url
            }
            : null;

        if (!oldPhoto) {
            return res.status(404).json({
                success: false,
                message: "No profile photo exists."
            });
        }

        profile.profilePhoto = {
            publicId: null,
            url: null
        };

        await profile.save();

        let cleanupPending = false;

        try {
            await deleteProfilePhoto(oldPhoto);
        } catch (cleanupError) {
            cleanupPending = true;
            console.error("Profile photo deletion cleanup failed:", cleanupError);
        }

        return res.status(200).json({
            success: true,
            cleanupPending,
            message: cleanupPending
                ? "Profile photo removed. Storage cleanup is pending."
                : "Profile photo removed successfully."
        });
    } catch (error) {
        console.error("Profile photo deletion error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to remove your profile photo."
        });
    }
};
// Upload or replace the artisan's cover photo.
exports.uploadCoverPhoto = async (req, res) => {
    const artisanUserId = req.user.id;
    let uploadedPhoto = null;

    try {
        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: "Please select a cover photo."
            });
        }

        const profile = await ArtisanProfile.findOne({
            user: artisanUserId
        });

        if (!profile) {
            return res.status(404).json({
                success: false,
                message: "Create your artisan profile before uploading a cover photo."
            });
        }

        const oldPhoto = profile.coverPhoto?.publicId
            ? {
                publicId: profile.coverPhoto.publicId,
                url: profile.coverPhoto.url
            }
            : null;

        uploadedPhoto = await uploadCoverPhoto(req.file);

        profile.coverPhoto = uploadedPhoto;
        await profile.save();

        let cleanupPending = false;

        if (oldPhoto?.publicId) {
            try {
                await deleteCoverPhoto(oldPhoto);
            } catch (cleanupError) {
                cleanupPending = true;
                console.error("Old cover photo cleanup failed:", cleanupError);
            }
        }

        return res.status(200).json({
            success: true,
            cleanupPending,
            message: cleanupPending
                ? "Cover photo updated. Old image cleanup is pending."
                : "Cover photo updated successfully.",
            coverPhoto: {
                url: profile.coverPhoto.url
            }
        });
    } catch (error) {
        if (uploadedPhoto) {
            try {
                await deleteCoverPhoto(uploadedPhoto);
            } catch (cleanupError) {
                console.error("New cover photo cleanup failed:", cleanupError);
            }
        }

        console.error("Cover photo upload error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to update your cover photo."
        });
    }
};

// Remove the artisan's cover photo.
exports.deleteCoverPhoto = async (req, res) => {
    const artisanUserId = req.user.id;

    try {
        const profile = await ArtisanProfile.findOne({
            user: artisanUserId
        });

        if (!profile) {
            return res.status(404).json({
                success: false,
                message: "Artisan profile not found."
            });
        }

        const oldPhoto = profile.coverPhoto?.publicId
            ? {
                publicId: profile.coverPhoto.publicId,
                url: profile.coverPhoto.url
            }
            : null;

        if (!oldPhoto) {
            return res.status(404).json({
                success: false,
                message: "No cover photo exists."
            });
        }

        profile.coverPhoto = {
            publicId: null,
            url: null
        };

        await profile.save();

        let cleanupPending = false;

        try {
            await deleteCoverPhoto(oldPhoto);
        } catch (cleanupError) {
            cleanupPending = true;
            console.error("Cover photo deletion cleanup failed:", cleanupError);
        }

        return res.status(200).json({
            success: true,
            cleanupPending,
            message: cleanupPending
                ? "Cover photo removed. Storage cleanup is pending."
                : "Cover photo removed successfully."
        });
    } catch (error) {
        console.error("Cover photo deletion error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to remove your cover photo."
        });
    }
};