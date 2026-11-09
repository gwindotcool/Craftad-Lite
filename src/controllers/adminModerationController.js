const User = require("../models/User");
const Escrow = require("../models/Escrow"); // Adjust model name if your escrow ledger is structured differently
const Transaction = require("../models/Transaction");

// @desc    Get all platform users (customers and artisans) with optional filters
// @route   GET /api/admin/users
const getAllUsers = async (req, res) => {
    try {
        const { role, status, search } = req.query;
        let query = {};

        if (role) query.role = role;
        if (status === "suspended") query.isActive = false;
        if (status === "active") query.isActive = true;

        if (search) {
            query.$or = [
                { email: { $regex: search, $options: "i" } },
                { fullName: { $regex: search, $options: "i" } }
            ];
        }

        const users = await User.find(query).select("-password").sort({ createdAt: -1 });

        res.status(200).json({
            success: true,
            count: users.length,
            users
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

// @desc    Suspend or activate a user account
// @route   PATCH /api/admin/users/:userId/status
const updateUserStatus = async (req, res) => {
    try {
        const { userId } = req.params;
        const { isActive } = req.body; // Expects boolean: true (active) or false (suspended)

        if (typeof isActive !== "boolean") {
            return res.status(400).json({
                success: false,
                message: "Please provide a valid boolean value for 'isActive'"
            });
        }

        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({
                success: false,
                message: "User not found"
            });
        }

        user.isActive = isActive;
        await user.save();

        res.status(200).json({
            success: true,
            message: `User account has been ${isActive ? "activated" : "suspended"} successfully`,
            user: {
                id: user._id,
                email: user.email,
                fullName: user.fullName,
                role: user.role,
                isActive: user.isActive
            }
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

// @desc    Verify or unverify an artisan account
// @route   PATCH /api/admin/users/:userId/verify
const verifyArtisan = async (req, res) => {
    try {
        const { userId } = req.params;
        const { isVerified } = req.body; // Expects boolean: true or false

        if (typeof isVerified !== "boolean") {
            return res.status(400).json({
                success: false,
                message: "Please provide a valid boolean value for 'isVerified'"
            });
        }

        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({
                success: false,
                message: "User not found"
            });
        }

        if (user.role !== "artisan") {
            return res.status(400).json({
                success: false,
                message: "Target user is not an artisan. Verification only applies to artisans."
            });
        }
        if (user.isVerified === isVerified) {
            return res.status(400).json({
                success: false,
                message: `Artisan is already ${isVerified ? "verified" : "unverified"}`
            });
        }

        user.isVerified = isVerified;
        await user.save();

        res.status(200).json({
            success: true,
            message: `Artisan account has been ${isVerified ? "verified" : "unverified"} successfully`,
            user: {
                id: user._id,
                email: user.email,
                fullName: user.fullName,
                role: user.role,
                isVerified: user.isVerified
            }
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

// @desc    Get platform analytics and summary metrics
// @route   GET /api/admin/stats
const getAdminStats = async (req, res) => {
    try {
        const [totalUsers, activeEscrows, volumeResult] = await Promise.all([
            User.countDocuments(),
            Escrow.countDocuments({ status: { $in: ["funded", "active", "held", "pending"] } }).catch(() => 0),
            Transaction.aggregate([
                { $match: { status: "successful" } },
                { $group: { _id: null, totalVolume: { $sum: "$amount" } } }
            ])
        ]);

        const totalVolume = volumeResult.length > 0 ? volumeResult[0].totalVolume : 0;

        return res.status(200).json({
            success: true,
            stats: {
                totalUsers,
                activeEscrows,
                totalVolume
            }
        });
    } catch (error) {
        console.error(`[Admin Stats Error - User ${req.user?.id}]:`, error);
        return res.status(500).json({
            success: false,
            message: "Internal server error while fetching admin statistics."
        });
    }
};

module.exports = { getAllUsers, updateUserStatus, verifyArtisan, getAdminStats };