
const express = require("express");
const router = express.Router();

const inspectionController = require("../controllers/inspectionController");
const { protect } = require("../middleware/authMiddleware");

// All inspection routes require authentication.
router.use(protect);

// Request an inspection for an application.
router.post(
    "/application/:applicationId",
    inspectionController.requestInspection
);

// Accept or decline an inspection request.
router.patch(
    "/:inspectionId/respond",
    inspectionController.respondToInspection
);

// Propose an inspection date.
router.patch(
    "/:inspectionId/propose-date",
    inspectionController.proposeInspectionDate
);

// Accept or decline a proposed inspection date.
router.patch(
    "/:inspectionId/confirm-date",
    inspectionController.confirmInspectionDate
);

// Cancel an inspection.
router.patch(
    "/:inspectionId/cancel",
    inspectionController.cancelInspection
);

module.exports = router;
