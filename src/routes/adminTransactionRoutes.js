const express = require("express");
const router = express.Router();
const { getAllTransactions } = require("../controllers/adminTransactionController");
const { protectAdmin, restrictTo } = require("../middleware/adminAuth"); // Match your middleware path

// Protect all transaction routes
router.use(protectAdmin);

// Get all marketplace transactions
router.get("/", getAllTransactions);

module.exports = router;