
const mongoose = require("mongoose");
const ArtisanProfile = require("../models/ArtisanProfile");

const ALLOWED_PROFILE_FIELDS = [
    "skills",
    "yearsOfExperience",
    "bio",
    "serviceAreas",
    "serviceRadiusKm",
    "serviceLocations",
    "location"
];

const MAX_SKILLS = 20;
const MAX_SKILL_LENGTH = 60;
const MAX_SERVICE_AREAS = 20;
const MAX_SERVICE_AREA_LENGTH = 100;
const MAX_BIO_LENGTH = 1000;

const sendValidationError = (res, message) =>
    res.status(400).json({
        success: false,
        message
    });

const validateProfileFields = (body, isCreate = false) => {
    if (
        !body ||
        typeof body !== "object" ||
        Array.isArray(body)
    ) {
        return "A valid profile request body is required.";
    }

    const keys = Object.keys(body);

    const unexpectedFields = keys.filter(
        key => !ALLOWED_PROFILE_FIELDS.includes(key)
    );

    if (unexpectedFields.length > 0) {
        return `Unsupported profile field(s): ${unexpectedFields.join(", ")}`;
    }

    if (isCreate) {
        const requiredFields = [
            "skills",
            "yearsOfExperience",
            "location"
        ];

        const missingFields = requiredFields.filter(
            field => body[field] === undefined
        );

        if (missingFields.length > 0) {
            return `Missing required field(s): ${missingFields.join(", ")}`;
        }
    }

    if (body.skills !== undefined) {
        if (!Array.isArray(body.skills)) {
            return "Skills must be provided as an array.";
        }

        if (body.skills.length === 0) {
            return "At least one skill is required";
        }

        if (body.skills.length > MAX_SKILLS) {
            return `You cannot provide more than ${MAX_SKILLS} skills.`;
        }

        const normalizedSkills = body.skills.map(skill =>
            typeof skill === "string" ? skill.trim() : ""
        );

        if (
            normalizedSkills.some(
                skill =>
                    !skill ||
                    skill.length > MAX_SKILL_LENGTH
            )
        ) {
            return `Each skill must contain between 1 and ${MAX_SKILL_LENGTH} characters.`;
        }

        const uniqueSkills = new Set(
            normalizedSkills.map(skill => skill.toLowerCase())
        );

        if (uniqueSkills.size !== normalizedSkills.length) {
            return "Duplicate skills are not allowed.";
        }

        body.skills = normalizedSkills;
    }

    if (body.yearsOfExperience !== undefined) {
        if (
            !Number.isInteger(body.yearsOfExperience) ||
            body.yearsOfExperience < 0 ||
            body.yearsOfExperience > 60
        ) {
            return "Years of experience must be a whole number between 0 and 60.";
        }
    }

    if (body.bio !== undefined) {
        if (
            typeof body.bio !== "string" ||
            body.bio.trim().length > MAX_BIO_LENGTH
        ) {
            return `Biography must be a string of no more than ${MAX_BIO_LENGTH} characters.`;
        }

        body.bio = body.bio.trim();
    }

    if (body.serviceAreas !== undefined) {
        if (
            !Array.isArray(body.serviceAreas) ||
            body.serviceAreas.length > MAX_SERVICE_AREAS
        ) {
            return `Provide an array containing no more than ${MAX_SERVICE_AREAS} service areas.`;
        }

        const normalizedAreas = body.serviceAreas.map(area =>
            typeof area === "string" ? area.trim() : ""
        );

        if (
            normalizedAreas.some(
                area =>
                    !area ||
                    area.length > MAX_SERVICE_AREA_LENGTH
            )
        ) {
            return `Each service area must contain between 1 and ${MAX_SERVICE_AREA_LENGTH} characters.`;
        }

        const uniqueAreas = new Set(
            normalizedAreas.map(area => area.toLowerCase())
        );

        if (uniqueAreas.size !== normalizedAreas.length) {
            return "Duplicate service areas are not allowed.";
        }

        body.serviceAreas = normalizedAreas;
    }

    if (body.serviceRadiusKm !== undefined) {
        if (
            typeof body.serviceRadiusKm !== "number" ||
            !Number.isFinite(body.serviceRadiusKm) ||
            body.serviceRadiusKm < 1 ||
            body.serviceRadiusKm > 200
        ) {
            return "Service radius must be a number between 1 and 200 kilometres.";
        }
    }

    if (body.serviceLocations !== undefined) {
        if (
            !Array.isArray(body.serviceLocations) ||
            body.serviceLocations.length > MAX_SERVICE_AREAS
        ) {
            return `Provide an array containing no more than ${MAX_SERVICE_AREAS} service locations.`;
        }

        const normalizedLocations = body.serviceLocations.map((item) => {
            if (
                !item ||
                typeof item !== "object" ||
                Array.isArray(item)
            ) {
                return null;
            }

            const keys = Object.keys(item);

            if (
                keys.some(key => !["area", "radiusKm"].includes(key))
            ) {
                return null;
            }

            const area =
                typeof item.area === "string" ? item.area.trim() : "";

            if (
                !area ||
                area.length > MAX_SERVICE_AREA_LENGTH
            ) {
                return null;
            }

            if (
                typeof item.radiusKm !== "number" ||
                !Number.isFinite(item.radiusKm) ||
                item.radiusKm < 1 ||
                item.radiusKm > 200
            ) {
                return null;
            }

            return {
                area,
                radiusKm: item.radiusKm
            };
        });

        if (normalizedLocations.some(item => item === null)) {
            return "Each service location must have a valid area and a radius between 1 and 200 kilometres.";
        }

        const uniqueAreas = new Set(
            normalizedLocations.map(item => item.area.toLowerCase())
        );

        if (uniqueAreas.size !== normalizedLocations.length) {
            return "Duplicate service locations are not allowed.";
        }

        body.serviceLocations = normalizedLocations;

        // Keep legacy fields synchronized for older backend consumers.
        body.serviceAreas = normalizedLocations.map(item => item.area);

        if (normalizedLocations.length > 0) {
            body.serviceRadiusKm = normalizedLocations[0].radiusKm;
        }
    }

    if (body.location !== undefined) {
        const location = body.location;

        if (
            !location ||
            typeof location !== "object" ||
            Array.isArray(location)
        ) {
            return "A valid GeoJSON location is required.";
        }

        const locationKeys = Object.keys(location);

        if (
            locationKeys.length !== 2 ||
            !locationKeys.includes("type") ||
            !locationKeys.includes("coordinates")
        ) {
            return "Location must contain only type and coordinates.";
        }

        if (
            location.type !== "Point" ||
            !Array.isArray(location.coordinates) ||
            location.coordinates.length !== 2
        ) {
            return "Location must be a GeoJSON Point with [longitude, latitude].";
        }

        const [longitude, latitude] = location.coordinates;

        if (
            typeof longitude !== "number" ||
            typeof latitude !== "number" ||
            !Number.isFinite(longitude) ||
            !Number.isFinite(latitude) ||
            longitude < -180 ||
            longitude > 180 ||
            latitude < -90 ||
            latitude > 90
        ) {
            return "Location coordinates must contain a valid longitude and latitude.";
        }
    }

    return null;
};

const handleProfileError = (res, error) => {
    if (
        error.name === "ValidationError" ||
        error.name === "CastError"
    ) {
        return res.status(400).json({
            success: false,
            message: error.message
        });
    }

    if (error.code === 11000) {
        return res.status(409).json({
            success: false,
            message: "An artisan profile already exists for this account."
        });
    }

    console.error("Artisan profile error:", error);

    return res.status(500).json({
        success: false,
        message: "An unexpected error occurred while processing your profile."
    });
};

exports.createProfile = async (req, res) => {
    try {
        const userId = req.user?.id;

        if (!userId) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        const validationError = validateProfileFields(
            req.body,
            true
        );

        if (validationError) {
            return sendValidationError(res, validationError);
        }

        const existingProfile = await ArtisanProfile.findOne({
            user: userId
        });

        if (existingProfile) {
            return res.status(400).json({
                success: false,
                message: "Artisan profile already exists"
            });
        }

        const profile = await ArtisanProfile.create({
            ...req.body,
            user: userId
        });

        return res.status(201).json({
            success: true,
            message: "Profile created",
            profile
        });
    } catch (error) {
        return handleProfileError(res, error);
    }
};

exports.getMyProfile = async (req, res) => {
    try {
        const profile = await ArtisanProfile.findOne({
            user: req.user.id
        });

        if (!profile) {
            return res.status(404).json({
                success: false,
                message: "Artisan profile not found"
            });
        }

        return res.status(200).json({
            success: true,
            artisan: profile
        });
    } catch (error) {
        return handleProfileError(res, error);
    }
};

exports.updateProfile = async (req, res) => {
    try {
        const userId = req.user?.id;

        if (!userId) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        const validationError = validateProfileFields(req.body);

        if (validationError) {
            return sendValidationError(res, validationError);
        }

        if (Object.keys(req.body || {}).length === 0) {
            return sendValidationError(
                res,
                "Provide at least one profile field to update."
            );
        }

        const profile = await ArtisanProfile.findOne({
            user: userId
        });

        if (!profile) {
            return res.status(404).json({
                success: false,
                message: "Artisan profile not found"
            });
        }

        const updateData = { ...req.body };

        // Support older clients that still submit serviceAreas.
        // Preserve the artisan's existing radius for each area.
        if (
            updateData.serviceAreas !== undefined &&
            updateData.serviceLocations === undefined
        ) {
            const existingLocations = Array.isArray(profile.serviceLocations)
                ? profile.serviceLocations
                : [];

            updateData.serviceLocations = updateData.serviceAreas.map(area => {
                const existingLocation = existingLocations.find(
                    item =>
                        item.area?.trim().toLowerCase() === area.toLowerCase()
                );

                return {
                    area,
                    radiusKm:
                        existingLocation?.radiusKm ??
                        profile.serviceRadiusKm ??
                        10
                };
            });
        }

        for (const field of ALLOWED_PROFILE_FIELDS) {
            if (updateData[field] !== undefined) {
                profile[field] = updateData[field];
            }
        }

        await profile.save();

        return res.status(200).json({
            success: true,
            message: "Artisan profile updated successfully",
            profile
        });
    } catch (error) {
        return handleProfileError(res, error);
    }
};
