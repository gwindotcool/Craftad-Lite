const User = require("../models/User");
const ArtisanProfile = require("../models/ArtisanProfile");

const {
    getPublicArtisans,
    getPublicArtisanById
} = require("../services/artisanProfileService");

// GET /api/artisans/public
exports.getPublicArtisans = async (req, res) => {
    try {
        const result = await getPublicArtisans({
            page: req.query.page,
            limit: req.query.limit,
            skill: req.query.skill,
            area: req.query.area
        });

        return res.status(200).json({
            success: true,
            ...result
        });
    } catch (error) {
        console.error("Public artisan discovery error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve public artisans."
        });
    }
};

// GET /api/artisans/public/:artisanId
exports.getPublicArtisanById = async (req, res) => {
    try {
        const artisan = await getPublicArtisanById(
            req.params.artisanId
        );

        if (!artisan) {
            return res.status(404).json({
                success: false,
                message: "Public artisan profile not found."
            });
        }

        return res.status(200).json({
            success: true,
            artisan
        });
    } catch (error) {
        console.error("Public artisan profile error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve artisan profile."
        });
    }
};

// PATCH /api/artisans/me/visibility
exports.updatePublicVisibility = async (req, res) => {
    try {
        // Only isPublic is allowed in this request.
        const requestKeys = Object.keys(req.body);

        if (
            requestKeys.length !== 1 ||
            requestKeys[0] !== "isPublic" ||
            typeof req.body.isPublic !== "boolean"
        ) {
            return res.status(400).json({
                success: false,
                message: "Provide only a boolean isPublic value."
            });
        }

        const profile = await ArtisanProfile.findOne({
            user: req.user.id
        });

        if (!profile) {
            return res.status(404).json({
                success: false,
                message: "Artisan profile not found."
            });
        }

        // Artisans must always be able to hide their profiles,
        // even if their profiles are incomplete.
        if (req.body.isPublic === false) {
            profile.isPublic = false;
            await profile.save();

            return res.status(200).json({
                success: true,
                message: "Your artisan profile is now private.",
                isPublic: profile.isPublic,
                data: {
                    isPublic: profile.isPublic
                }
            });
        }

        // Fetch the account details needed for public presentation.
        const user = await User.findById(req.user.id)
            .select("fullName role isActive");

        if (!user || user.role !== "artisan" || !user.isActive) {
            return res.status(400).json({
                success: false,
                message: "Your artisan account must be active before your profile can be public."
            });
        }

        const missingRequirements = [];

        // Account name
        if (
            typeof user.fullName !== "string" ||
            !user.fullName.trim()
        ) {
            missingRequirements.push("a valid display name");
        }

        // Skills
        if (
            !Array.isArray(profile.skills) ||
            !profile.skills.some(
                skill =>
                    typeof skill === "string" &&
                    skill.trim().length > 0
            )
        ) {
            missingRequirements.push("at least one skill");
        }

        // Experience
        if (
            !Number.isFinite(profile.yearsOfExperience) ||
            profile.yearsOfExperience < 0
        ) {
            missingRequirements.push("valid years of experience");
        }

        // Bio
        if (
            typeof profile.bio !== "string" ||
            !profile.bio.trim()
        ) {
            missingRequirements.push("a professional bio");
        }

        // Service coverage
        const hasNewServiceLocations =
            Array.isArray(profile.serviceLocations) &&
            profile.serviceLocations.some(
                item =>
                    item &&
                    typeof item.area === "string" &&
                    item.area.trim().length > 0 &&
                    Number.isFinite(item.radiusKm) &&
                    item.radiusKm >= 1 &&
                    item.radiusKm <= 200
            );

        const hasLegacyServiceAreas =
            Array.isArray(profile.serviceAreas) &&
            profile.serviceAreas.some(
                area =>
                    typeof area === "string" &&
                    area.trim().length > 0
            );

        if (!hasNewServiceLocations && !hasLegacyServiceAreas) {
            missingRequirements.push("at least one service area");
        }

        // Location
        const coordinates = profile.location?.coordinates;

        const validLocation =
            profile.location?.type === "Point" &&
            Array.isArray(coordinates) &&
            coordinates.length === 2 &&
            Number.isFinite(coordinates[0]) &&
            Number.isFinite(coordinates[1]) &&
            coordinates[0] >= -180 &&
            coordinates[0] <= 180 &&
            coordinates[1] >= -90 &&
            coordinates[1] <= 90;

        if (!validLocation) {
            missingRequirements.push("a valid service location");
        }

        if (missingRequirements.length > 0) {
            return res.status(400).json({
                success: false,
                message: "Complete your artisan profile before making it public.",
                missingRequirements
            });
        }

        profile.isPublic = true;
        await profile.save();

        return res.status(200).json({
            success: true,
            message: "Your artisan profile is now public.",
            isPublic: profile.isPublic,
            data: {
                isPublic: profile.isPublic
            }
        });

    } catch (error) {
        console.error(
            "Update public artisan visibility error:",
            error
        );

        return res.status(500).json({
            success: false,
            message: "Failed to update artisan profile visibility."
        });
    }
};