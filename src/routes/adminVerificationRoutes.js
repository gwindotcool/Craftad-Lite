
const express = require("express");
const router = express.Router();

const {
    getVerificationQueue,
    getVerificationDocument,
    approveVerification,
    rejectVerification
} = require("../controllers/adminVerificationController");

const {
    protectAdmin,
    restrictTo
} = require("../middleware/adminAuth");

// Every route requires an authenticated admin.
router.use(protectAdmin);

// Moderators and super admins can review identity submissions.
router.use(restrictTo("moderator", "super_admin"));

// Get submissions awaiting review.
router.get("/", getVerificationQueue);

// Retrieve a private identity document.
router.get("/:artisanId/document", getVerificationDocument);

// Approve an identity verification submission.
router.patch("/:artisanId/approve", approveVerification);

// Reject an identity verification submission.
router.patch("/:artisanId/reject", rejectVerification);

module.exports = router;
