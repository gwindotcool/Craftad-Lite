const express = require("express");
const cors = require("cors");
const helmet = require('helmet');
const mongoSanitize = require('express-mongo-sanitize');
const rateLimit = require('express-rate-limit');

const app = express();

app.set('trust proxy', 1);

const authRoutes = require("./src/routes/authRoutes");
const artisanRoutes = require("./src/routes/artisanRoutes");
const workShowcaseRoutes = require("./src/routes/workShowcaseRoutes");
const jobRoutes = require("./src/routes/jobRoutes");
const applicationRoutes = require("./src/routes/applicationRoutes");
const reviewRoutes = require("./src/routes/reviewRoutes");
const walletRoutes = require("./src/routes/walletRoutes");
const transactionRoutes = require("./src/routes/transactionRoutes");
const notificationRoutes = require("./src/routes/notificationRoutes");
const webhookRoute = require("./src/routes/webhookRoute");
const chatRoutes = require("./src/routes/chatRoutes");
const adminAuthRoutes = require("./src/routes/adminAuthRoutes");
const adminUserRoutes = require("./src/routes/adminUserRoutes");
const adminVerificationRoutes = require("./src/routes/adminVerificationRoutes");
const adminEscrowRoutes = require("./src/routes/adminEscrowRoutes");
const adminTransactionRoutes = require("./src/routes/adminTransactionRoutes");
const escrowRoutes = require("./src/routes/escrowRoutes");
const swaggerUi = require("swagger-ui-express");
const swaggerSpec = require("./src/config/swagger");
const adminDashboardRoutes = require("./src/routes/adminDashboardRoutes");
const inspectionRoutes = require("./src/routes/inspectionRoutes");

// 1. WEBHOOKS (Must be before express.json() and before rate limiters)
app.use("/api/webhook", webhookRoute);

// 2. SECURITY HEADERS & CORS
app.use(helmet());

const allowedOrigins = [
    process.env.FRONTEND_URL,
    process.env.ADMIN_DASHBOARD_URL,
    process.env.BACKEND_URL,
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:3000",
    "http://localhost:8080",
    "http://192.168.68.54:5173"
].filter(Boolean);

app.use(cors({
    origin: function (origin, callback) {
        if (!origin || allowedOrigins.includes(origin)) {
            callback(null, true);
        } else {
            callback(new Error('Blocked by CORS'));
        }
    },
    credentials: true
}));

// 3. BODY PARSER
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// 4. RATE LIMITING
const globalLimiter = rateLimit({
    max: 100,
    windowMs: 15 * 60 * 1000,
    message: {
        success: false,
        error: 'Too many requests from this IP, please try again in 15 minutes.'
    }
});

// Apply the global limiter only in production.
if (process.env.NODE_ENV === 'production') {
    app.use('/api', globalLimiter);
}

const authLimiter = rateLimit({
    max: 5,
    windowMs: 15 * 60 * 1000,
    message: { success: false, error: 'Too many login attempts. Account locked for 15 minutes.' }
});

app.use('/api/auth/login', authLimiter);
app.use('/api/admin/auth/login', authLimiter);

// 5. DATA SANITIZATION
app.use((req, res, next) => {
    if (req.body) mongoSanitize.sanitize(req.body);
    if (req.query) mongoSanitize.sanitize(req.query);
    if (req.params) mongoSanitize.sanitize(req.params);
    next();
});

// 5.5 SWAGGER API DOCUMENTATION SETUP
app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec));

// 6. STANDARD API ROUTES
app.use("/api/admin/auth", adminAuthRoutes);
app.use("/api/admin/users", adminUserRoutes);
app.use("/api/admin/verification", adminVerificationRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/artisans", artisanRoutes);
app.use("/api/work-showcases", workShowcaseRoutes);
app.use("/api/job", jobRoutes);
app.use("/api/applications", applicationRoutes);
app.use("/api/reviews", reviewRoutes);
app.use("/api/wallet", walletRoutes);
app.use("/api/transactions", transactionRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/escrow", escrowRoutes);
app.use("/api/admin/transactions", adminTransactionRoutes);
app.use("/api/admin/escrows", adminEscrowRoutes);
app.use("/api/admin", adminDashboardRoutes);
app.use("/api/inspections", inspectionRoutes);

app.get("/api/health", (req, res) => {
    res.status(200).json({ success: true, message: "Craftad API is running securely" });
});

// 7. GLOBAL ERROR HANDLING MIDDLEWARE
app.use((err, req, res, next) => {
    console.error("🔥 Unhandled Error:", err.stack);

    const statusCode = err.statusCode || 500;
    res.status(statusCode).json({
        success: false,
        message: err.message || "Internal server error",
        ...(process.env.NODE_ENV === "development" && { stack: err.stack })
    });
});

module.exports = app;