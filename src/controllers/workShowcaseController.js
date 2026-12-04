const User = require("../models/User");
const ArtisanProfile = require("../models/ArtisanProfile");

const {
    createShowcase,
    updateShowcase,
    requestConsent,
    getCustomerConsentRequests,
    getCustomerConsentPreview,
    respondToConsent,
    withdrawConsent,
    getArtisanShowcases,
    getPublicShowcases
} = require("../services/workShowcaseService");

const serializeShowcase = (showcase) => ({
    id: showcase._id,
    description: showcase.description,
    status: showcase.status,
    version: showcase.version,
    mediaCount: showcase.stagedMedia?.length || 0,
    consentRequestedAt: showcase.consentRequestedAt || null,
    publishedAt: showcase.publishedAt || null,
    withdrawnAt: showcase.withdrawnAt || null,
    createdAt: showcase.createdAt,
    updatedAt: showcase.updatedAt
});

const sendError = (res, error, fallbackMessage) => {
    const statusCode = error.statusCode || 500;

    if (statusCode >= 500) {
        console.error(fallbackMessage, error);
    }

    return res.status(statusCode).json({
        success: false,
        message: statusCode >= 500
            ? fallbackMessage
            : error.message
    });
};

// ARTISAN: create a showcase for a verified job.
const create = async (req, res) => {
    try {
        const showcase = await createShowcase({
            artisanUserId: req.user.id,
            jobId: req.body.jobId,
            description: req.body.description,
            files: req.files
        });

        return res.status(201).json({
            success: true,
            message: "Work showcase created.",
            showcase: serializeShowcase(showcase)
        });
    } catch (error) {
        return sendError(
            res,
            error,
            "Unable to create work showcase."
        );
    }
};

// ARTISAN: edit the showcase. Any edit resets consent.
const update = async (req, res) => {
    try {
        const showcase = await updateShowcase({
            artisanUserId: req.user.id,
            showcaseId: req.params.showcaseId,
            description: req.body.description,
            files: req.files
        });

        return res.status(200).json({
            success: true,
            message: "Work showcase updated. A new consent request is required before publication.",
            showcase: serializeShowcase(showcase)
        });
    } catch (error) {
        return sendError(
            res,
            error,
            "Unable to update work showcase."
        );
    }
};

// ARTISAN: submit the current version for customer consent.
const requestCustomerConsent = async (req, res) => {
    try {
        const result = await requestConsent({
            artisanUserId: req.user.id,
            showcaseId: req.params.showcaseId
        });

        return res.status(200).json({
            success: true,
            message: "Customer consent requested.",
            showcase: serializeShowcase(result.showcase),
            preview: result.preview
        });
    } catch (error) {
        return sendError(
            res,
            error,
            "Unable to request customer consent."
        );
    }
};
// ARTISAN: list the signed-in artisan's own work showcases.
const getMyShowcases = async (req, res) => {
    try {
        const result = await getArtisanShowcases({
            artisanUserId: req.user.id,
            page: req.query.page,
            limit: req.query.limit
        });

        return res.status(200).json({
            success: true,
            ...result
        });
    } catch (error) {
        return sendError(
            res,
            error,
            "Unable to retrieve your work showcases."
        );
    }
};

// CUSTOMER: list pending consent requests.
const getMyConsentRequests = async (req, res) => {
    try {
        const result = await getCustomerConsentRequests({
            customerUserId: req.user.id,
            page: req.query.page,
            limit: req.query.limit
        });

        return res.status(200).json({
            success: true,
            ...result
        });
    } catch (error) {
        return sendError(
            res,
            error,
            "Unable to retrieve consent requests."
        );
    }
};

// CUSTOMER: retrieve the exact submitted version for review.
const getConsentPreview = async (req, res) => {
    try {
        const preview = await getCustomerConsentPreview({
            customerUserId: req.user.id,
            showcaseId: req.params.showcaseId
        });

        return res.status(200).json({
            success: true,
            preview
        });
    } catch (error) {
        return sendError(
            res,
            error,
            "Unable to retrieve the consent preview."
        );
    }
};

// CUSTOMER: approve or reject a submitted showcase.
const respondToCustomerConsent = async (req, res) => {
    try {
        const showcase = await respondToConsent({
            customerUserId: req.user.id,
            showcaseId: req.params.showcaseId,
            decision: req.body.decision,
            reason: req.body.reason
        });

        return res.status(200).json({
            success: true,
            message: req.body.decision === "approved"
                ? "Work showcase approved for publication."
                : "Work showcase declined.",
            showcase: serializeShowcase(showcase)
        });
    } catch (error) {
        return sendError(
            res,
            error,
            "Unable to process the consent decision."
        );
    }
};

// CUSTOMER: withdraw previously granted consent.
const withdrawCustomerConsent = async (req, res) => {
    try {
        const showcase = await withdrawConsent({
            customerUserId: req.user.id,
            showcaseId: req.params.showcaseId,
            reason: req.body.reason
        });

        return res.status(200).json({
            success: true,
            message: "Consent withdrawn. The showcase is no longer publicly available.",
            showcase: serializeShowcase(showcase)
        });
    } catch (error) {
        return sendError(
            res,
            error,
            "Unable to withdraw consent."
        );
    }
};

// PUBLIC: return showcases only for an active artisan with a public profile.
const getArtisanPublicShowcases = async (req, res) => {
    try {
        const artisan = await User.findOne({
            _id: req.params.artisanId,
            role: "artisan",
            isActive: true
        }).select("_id");

        if (!artisan) {
            return res.status(404).json({
                success: false,
                message: "Artisan not found."
            });
        }

        const profile = await ArtisanProfile.findOne({
            user: artisan._id,
            isPublic: true
        }).select("_id");

        if (!profile) {
            return res.status(404).json({
                success: false,
                message: "Public artisan profile not found."
            });
        }

        const result = await getPublicShowcases({
            artisanProfileId: profile._id,
            page: req.query.page,
            limit: req.query.limit
        });

        return res.status(200).json({
            success: true,
            ...result
        });
    } catch (error) {
        return sendError(
            res,
            error,
            "Unable to retrieve public work showcases."
        );
    }
};

module.exports = {
    create,
    update,
    requestCustomerConsent,
    getMyShowcases,
    getMyConsentRequests,
    getConsentPreview,
    respondToCustomerConsent,
    withdrawCustomerConsent,
    getArtisanPublicShowcases
};
