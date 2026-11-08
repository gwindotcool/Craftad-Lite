const express = require("express");
const router = express.Router();
const { getDashboardStats } = require("../controllers/adminDashboardController");
const { protectAdmin } = require("../middleware/adminAuth");

router.use(protectAdmin);

router.get("/dashboard-stats", getDashboardStats);

module.exports = router;