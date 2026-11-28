const express = require("express");
const router = express.Router();

const escrowController = require("../controllers/escrowController");
const { protect } = require("../middleware/authMiddleware");
const { protectAdmin, restrictTo } = require("../middleware/adminAuth");

router.patch('/:id/release', protect, escrowController.releaseEscrow);

router.patch('/:id/dispute', protect, escrowController.raiseDispute)

router.patch('/:id/resolve', protectAdmin, restrictTo("super_admin"), escrowController.resolveDispute);

module.exports = router;