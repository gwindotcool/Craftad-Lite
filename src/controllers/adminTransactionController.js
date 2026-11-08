const Transaction = require("../models/Transaction"); // Adjust to match your transaction model path

// @desc    Get all marketplace transactions for admin oversight
// @route   GET /api/admin/transactions
const getAllTransactions = async (req, res) => {
    try {
        const transactions = await Transaction.find({})
            .populate("user", "name email role")
            .sort({ createdAt: -1 });

        res.status(200).json({
            success: true,
            count: transactions.length,
            transactions
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

module.exports = { getAllTransactions };