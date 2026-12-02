
const express = require("express");

const router = express.Router();

const artisanController = require("../controllers/artisanController");
const artisanMediaController = require("../controllers/artisanMediaController");
const artisanPublicController = require("../controllers/artisanPublicController");
const workShowcaseController = require("../controllers/workShowcaseController");
const {submitVerification, getVerificationStatus} = require("../controllers/artisanVerificationController");
const uploadVerificationDocument = require("../middleware/verificationUpload");

const uploadArtisanImage = require("../middleware/artisanUpload");

const {
    protect,
    authorizeRoles
} = require("../middleware/authMiddleware");

// Public artisan discovery.
// These routes intentionally do not require authentication.
router.get(
    "/public",
    artisanPublicController.getPublicArtisans
);

router.get(
    "/public/:artisanId",
    artisanPublicController.getPublicArtisanById
);

router.get(
    "/public/:artisanId/work-showcases",
    workShowcaseController.getArtisanPublicShowcases
);

// Private artisan profile management.
router.post(
    "/create",
    protect,
    authorizeRoles("artisan"),
    artisanController.createProfile
);

router.get(
    "/me",
    protect,
    authorizeRoles("artisan"),
    artisanController.getMyProfile
);

router.patch(
    "/update",
    protect,
    authorizeRoles("artisan"),
    artisanController.updateProfile
);
router.post(
    "/me/verification",
    protect,
    authorizeRoles("artisan"),
    uploadVerificationDocument,
    submitVerification
);

// Public visibility is controlled by the artisan.
router.patch(
    "/me/visibility",
    protect,
    authorizeRoles("artisan"),
    artisanPublicController.updatePublicVisibility
);
router.get(
    "/me/verification",
    protect,
    authorizeRoles("artisan"),
    getVerificationStatus
);
// Portfolio management.
router.post(
    "/me/portfolio",
    protect,
    authorizeRoles("artisan"),
    uploadArtisanImage,
    artisanMediaController.uploadPortfolioImage
);

router.delete(
    "/me/portfolio/:mediaId",
    protect,
    authorizeRoles("artisan"),
    artisanMediaController.deletePortfolioImage
);

router.get(
    "/me/portfolio",
    protect,
    authorizeRoles("artisan"),
    artisanMediaController.getMyPortfolio
);
router.post(
    "/me/profile-photo",
    protect,
    authorizeRoles("artisan"),
    uploadArtisanImage,
    artisanMediaController.uploadProfilePhoto
);

router.delete(
    "/me/profile-photo",
    protect,
    authorizeRoles("artisan"),
    artisanMediaController.deleteProfilePhoto
);
router.post(
    "/me/cover-photo",
    protect,
    authorizeRoles("artisan"),
    (req, res, next) =>
        uploadArtisanImage(
            req,
            res,
            next,
            "Please select a cover photo."
        ),
    artisanMediaController.uploadCoverPhoto
);

router.delete(
    "/me/cover-photo",
    protect,
    authorizeRoles("artisan"),
    artisanMediaController.deleteCoverPhoto
);

module.exports = router;
