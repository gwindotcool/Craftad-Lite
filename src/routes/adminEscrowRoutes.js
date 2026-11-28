
const express = require("express");
const router = express.Router();

const { getAllEscrows } = require("../controllers/adminEscrowController");
const { protectAdmin } = require("../middleware/adminAuth");

router.use(protectAdmin);

// Admins can inspect escrow records.
// Financial resolution is handled exclusively by /api/escrow/:id/resolve.
router.get("/", getAllEscrows);

module.exports = router;
