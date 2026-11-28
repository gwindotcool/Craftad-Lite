
const Transaction = require("../models/Transaction");

exports.getMyTransactions = async (req, res) => {
    try {
        const transactions = await Transaction.find({
            user: req.user.id,
            type: { $ne: "platform_fee" }
        })
            .sort({ createdAt: -1 });

        return res.status(200).json({
            success: true,
            count: transactions.length,
            transactions
        });

    } catch (error) {
        console.error("Get personal transactions error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve your transactions."
        });
    }
};
