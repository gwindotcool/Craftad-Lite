const Admin = require("../models/Admin");
const jwt = require("jsonwebtoken");

const generateToken = (id, role) => {
    return jwt.sign({ id, role }, process.env.JWT_SECRET || "test_secret", { expiresIn: "1d" });
};

// @desc    Admin login
// @route   POST /api/admin/auth/login
const loginAdmin = async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                success: false,
                message: "Please provide email and password"
            });
        }

        // Normalize email input to prevent case-sensitivity or whitespace mismatches
        const sanitizedEmail = email.trim().toLowerCase();

        const admin = await Admin.findOne({ email: sanitizedEmail }).select("+password");
        if (!admin || !(await admin.comparePassword(password))) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password"
            });
        }

        if (!admin.isActive) {
            return res.status(403).json({
                success: false,
                message: "This admin account has been suspended"
            });
        }

        const token = generateToken(admin._id, admin.role);

        res.status(200).json({
            success: true,
            token,
            admin: {
                id: admin._id,
                name: admin.name,
                email: admin.email,
                role: admin.role
            }
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

// @desc    Register a new admin (Super Admin only)
// @route   POST /api/admin/auth/register
// @desc    Register a new admin (Public if 0 admins exist, otherwise Super Admin only)
// @route   POST /api/admin/auth/register
const registerAdmin = async (req, res) => {
    try {
        const { name, email, password, role } = req.body;

        // Check how many admins currently exist in the database
        const adminCount = await Admin.countDocuments();

        // If admins already exist, ensure the requester is authenticated as a super_admin
        if (adminCount > 0) {
            // (Assumes protectAdmin middleware populated req.admin)
            if (!req.admin || req.admin.role !== "super_admin") {
                return res.status(403).json({
                    success: false,
                    message: "Access denied: Only existing super admins can register new admin accounts"
                });
            }
        }

        const sanitizedEmail = email.trim().toLowerCase();
        const adminExists = await Admin.findOne({ email: sanitizedEmail });
        if (adminExists) {
            return res.status(400).json({
                success: false,
                message: "Admin with this email already exists"
            });
        }

        const admin = await Admin.create({
            name,
            email: sanitizedEmail,
            password,
            role: adminCount === 0 ? "super_admin" : (role || "admin")
        });

        res.status(201).json({
            success: true,
            message: "First super admin created successfully",
            admin: {
                id: admin._id,
                name: admin.name,
                email: admin.email,
                role: admin.role
            }
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

module.exports = { loginAdmin, registerAdmin };