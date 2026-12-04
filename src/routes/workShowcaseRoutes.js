const express = require("express");
const router = express.Router();

const { protect, authorizeRoles } = require("../middleware/authMiddleware");
const uploadWorkShowcaseImages = require("../middleware/workShowcaseUpload");
const workShowcaseController = require("../controllers/workShowcaseController");

// Artisan routes
router.post(
    "/",
    protect,
    authorizeRoles("artisan"),
    uploadWorkShowcaseImages,
    workShowcaseController.create
);

router.patch(
    "/:showcaseId",
    protect,
    authorizeRoles("artisan"),
    uploadWorkShowcaseImages.optional,
    workShowcaseController.update
);

router.post(
    "/:showcaseId/request-consent",
    protect,
    authorizeRoles("artisan"),
    workShowcaseController.requestCustomerConsent
);

// Customer routes
router.get(
    "/customer/consent-requests",
    protect,
    authorizeRoles("customer"),
    workShowcaseController.getMyConsentRequests
);
router.get(
    "/mine",
    protect,
    authorizeRoles("artisan"),
    workShowcaseController.getMyShowcases
);

router.get(
    "/:showcaseId/consent-preview",
    protect,
    authorizeRoles("customer"),
    workShowcaseController.getConsentPreview
);

router.post(
    "/:showcaseId/consent",
    protect,
    authorizeRoles("customer"),
    workShowcaseController.respondToCustomerConsent
);

router.post(
    "/:showcaseId/withdraw-consent",
    protect,
    authorizeRoles("customer"),
    workShowcaseController.withdrawCustomerConsent
);

module.exports = router;
