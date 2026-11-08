const express = require("express");
const router = express.Router();
const { getAllEscrows, adminReleaseEscrow, adminRefundEscrow } = require("../controllers/adminEscrowController");
const { protectAdmin, restrictTo } = require("../middleware/adminAuth"); // Adjust to your admin auth middleware

router.use(protectAdmin);

router.get("/", getAllEscrows);
router.post("/:id/force-release", restrictTo("super_admin"), adminReleaseEscrow);
router.post("/:id/refund", restrictTo("super_admin"), adminRefundEscrow);

module.exports = router;