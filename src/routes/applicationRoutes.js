const express = require('express');
const router = express.Router();
const applicationController = require('../controllers/applicationController');

const {
    protect,
    authorizeRoles
} = require("../middleware/authMiddleware");

router.post("/apply/:jobId", protect, authorizeRoles("artisan"),applicationController.applyForJob);
router.get("/job/:jobId", protect, authorizeRoles("customer"), applicationController.getJobApplications);

router.get("/my/:jobId", protect, authorizeRoles("artisan"), applicationController.getMyJobApplication);

router.patch("/accept/:applicationId", protect, authorizeRoles("customer", "artisan"), applicationController.acceptApplication);
router.get("/:applicationId/payment-status", protect, authorizeRoles("customer"), applicationController.getApplicationPaymentStatus);
router.patch("/:applicationId/reject",protect, authorizeRoles("customer"), applicationController.rejectApplication);
router.post("/:applicationId/offers", protect, authorizeRoles("customer", "artisan"), applicationController.submitPriceOffer);

router.get("/:applicationId/offers", protect, authorizeRoles("customer", "artisan"), applicationController.getPriceOffers);

module.exports = router;