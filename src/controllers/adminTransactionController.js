
const Transaction = require("../models/Transaction");
const User = require("../models/User");

const TRANSACTION_TYPES = [
    "wallet_fund",
    "withdrawal",
    "job_payment_escrow",
    "job_payment_release",
    "platform_fee",
    "escrow_refund",
    "escrow_funded",
    "withdrawal_refund"
];

const TRANSACTION_STATUSES = [
    "pending",
    "successful",
    "failed",
    "requires_review"
];

const WITHDRAWAL_STATUSES = [
    "pending",
    "successful",
    "failed",
    "requires_review"
];

const escapeRegex = (value) =>
    value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const parsePagination = (query) => {
    const page = Number.parseInt(query.page, 10) || 1;
    const requestedLimit = Number.parseInt(query.limit, 10) || 20;

    if (page < 1 || requestedLimit < 1) {
        return null;
    }

    return {
        page,
        limit: Math.min(requestedLimit, 100),
        skip: (page - 1) * Math.min(requestedLimit, 100)
    };
};

const buildSearchFilter = async (search) => {
    if (!search) return null;

    const regex = new RegExp(escapeRegex(search), "i");

    const matchingUserIds = await User.find({
        $or: [
            { fullName: regex },
            { email: regex }
        ]
    }).distinct("_id");

    return {
        $or: [
            { reference: regex },
            { description: regex },
            { user: { $in: matchingUserIds } }
        ]
    };
};

// @desc    Get paginated marketplace transactions
// @route   GET /api/admin/transactions
const getAllTransactions = async (req, res) => {
    try {
        const pagination = parsePagination(req.query);

        if (!pagination) {
            return res.status(400).json({
                success: false,
                message: "Page and limit must be positive integers."
            });
        }

        const { page, limit, skip } = pagination;
        const filter = {};

        if (req.query.type) {
            if (!TRANSACTION_TYPES.includes(req.query.type)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid transaction type."
                });
            }

            filter.type = req.query.type;
        }

        if (req.query.status) {
            if (!TRANSACTION_STATUSES.includes(req.query.status)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid transaction status."
                });
            }

            filter.status = req.query.status;
        }

        const search = typeof req.query.search === "string"
            ? req.query.search.trim().slice(0, 100)
            : "";

        const searchFilter = await buildSearchFilter(search);

        if (searchFilter) {
            Object.assign(filter, searchFilter);
        }

        const [transactions, total] = await Promise.all([
            Transaction.find(filter)
                .select("user type amount reference status description createdAt updatedAt")
                .populate("user", "fullName email role")
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),
            Transaction.countDocuments(filter)
        ]);

        return res.status(200).json({
            success: true,
            count: total,
            transactions,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit)
            }
        });
    } catch (error) {
        console.error("Admin transaction listing error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve transactions."
        });
    }
};

// @desc    Get paginated withdrawal transactions
// @route   GET /api/admin/transactions/withdrawals
const getWithdrawalTransactions = async (req, res) => {
    try {
        const pagination = parsePagination(req.query);

        if (!pagination) {
            return res.status(400).json({
                success: false,
                message: "Page and limit must be positive integers."
            });
        }

        const { page, limit, skip } = pagination;
        const filter = { type: "withdrawal" };

        if (req.query.status) {
            if (!WITHDRAWAL_STATUSES.includes(req.query.status)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid withdrawal status."
                });
            }

            filter.status = req.query.status;
        }

        const search = typeof req.query.search === "string"
            ? req.query.search.trim().slice(0, 100)
            : "";

        const searchFilter = await buildSearchFilter(search);

        if (searchFilter) {
            Object.assign(filter, searchFilter);
        }

        const [transactions, total] = await Promise.all([
            Transaction.find(filter)
                .select(
                    "user type amount reference status description createdAt updatedAt paystack.transferStatus paystack.lastWebhookAt"
                )
                .populate("user", "fullName email role")
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),
            Transaction.countDocuments(filter)
        ]);

        return res.status(200).json({
            success: true,
            count: total,
            withdrawals: transactions,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit)
            }
        });
    } catch (error) {
        console.error("Admin withdrawal listing error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve withdrawals."
        });
    }
};

module.exports = {
    getAllTransactions,
    getWithdrawalTransactions
};
