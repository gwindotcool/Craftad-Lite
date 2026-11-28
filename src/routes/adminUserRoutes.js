const express = require("express");
const router = express.Router();

const {
    getAllUsers,
    updateUserStatus
} = require("../controllers/adminModerationController");

const { protectAdmin } = require("../middleware/adminAuth");

// Protect all admin user routes
router.use(protectAdmin);

// Get all users
router.get("/", getAllUsers);

// Suspend or activate a user
router.patch("/:userId/status", updateUserStatus);

module.exports = router;