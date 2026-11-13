const User = require("../models/User");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

//Register User
exports.register = async (req, res) => {
    try {

        if (!req.body || Object.keys(req.body).length === 0) {
            return res.status(400).json({
                success: false,
                message: "Request body is missing or empty"
            });
        }

        const { fullName, email, password, role } = req.body;

        // Check if user already exists
        const existingUser = await User.findOne({ email });

        if (existingUser) {
            return res.status(400).json({
                success: false,
                message: "User already exists"
            });
        }



        // Hash password
        const hashedPassword = await bcrypt.hash(password, 12);

        // Create user
        const user = await User.create({
            fullName,
            email,
            password: hashedPassword,
            role
        });

        res.status(201).json({
            success: true,
            message: "User registered successfully",
            user: {
                id: user._id,
                fullName: user.fullName,
                email: user.email,
                role: user.role
            }
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

//login User

exports.login = async (req, res) => {
    try {
        const { email, password } = req.body;

        // Find user by email
        const user = await User.findOne({ email });

        if (!user) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password"
            });
        }
        if (!user.isActive) {
            return res.status(403).json({
                success: false,
                message: "Your account has been suspended by an administrator."
            });
        }

        // Compare entered password with hashed password
        const isPasswordCorrect = await bcrypt.compare(
            password,
            user.password
        );

        if (!isPasswordCorrect) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password"
            });
        }

        const token = jwt.sign(
            {
                userId: user._id,
                role: user.role
            },
            process.env.JWT_SECRET,
            {
                expiresIn: process.env.JWT_EXPIRES || "1d"
            }
        );

        res.status(200).json({
            success: true,
            message: "Login successful",
            token: token,
            user: {
                id: user._id,
                fullName: user.fullName,
                email: user.email,
                role: user.role
            }
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

exports.getProfile = async (req, res) => {
    try {
        const user = await User.findById(req.user.id)
            .select("-password")
        if (!user) {
            return res.status(401).json({
                success: false,
                message: "User does not exist"
            })
        }
        return res.status(200).json({
            success: true,
            user
        })
    }catch(error) {
        res.status(500).json({
            success: false,
            message: error.message
        })
    }
}


// POST /api/users/fcm-token
exports.registerFcmToken = async (req, res, next) => {
    try {
        const { token } = req.body;
        const userId = req.user.id;

        if (!token) {
            return res.status(400).json({ success: false, message: "FCM Token is required" });
        }

        // Add token if not already in user's fcmTokens array
        await User.findByIdAndUpdate(userId, {
            $addToSet: { fcmTokens: token },
        });

        res.status(200).json({
            success: true,
            message: "FCM token registered successfully",
        });
    } catch (error) {
        next(error);
    }
};

// DELETE /api/users/fcm-token

exports.removeFcmToken = async (req, res, next) => {
    try {
        const { token } = req.body;
        const userId = req.user.id;

        if (!token) {
            return res.status(400).json({
                success: false,
                message: "FCM Token is required"
            });
        }

        await User.findByIdAndUpdate(userId, {
            $pull: { fcmTokens: token },
        });

        res.status(200).json({
            success: true,
            message: "FCM token removed successfully",
        });
    } catch (error) {
        next(error);
    }
};
