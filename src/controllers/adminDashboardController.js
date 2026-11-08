const User = require("../models/User");
const Escrow = require("../models/Escrow");

// @desc    Get dashboard metrics and time-series financial aggregation
const getDashboardStats = async (req, res) => {
    try {
        // 1. Basic Counts & Totals
        const totalUsers = await User.countDocuments();
        const activeEscrowsCount = await Escrow.countDocuments({ escrowStatus: "HELD" });

        const volumeResult = await Escrow.aggregate([
            { $match: { escrowStatus: { $in: ["HELD", "RELEASED", "FORCED_RELEASED", "DISPUTED"] } } },
            {
                $group: {
                    _id: null,
                    totalVolume: { $sum: "$amount" },
                    totalFees: { $sum: "$platformFee" }
                }
            }
        ]);

        const totalVolume = volumeResult[0]?.totalVolume || 0;
        const totalFees = volumeResult[0]?.totalFees || 0;

        // 2. Monthly Time-Series Aggregation for Recharts Area Chart
        const monthlyData = await Escrow.aggregate([
            {
                $group: {
                    _id: {
                        year: { $year: "$createdAt" },
                        month: { $month: "$createdAt" }
                    },
                    volume: { $sum: "$amount" },
                    fees: { $sum: "$platformFee" }
                }
            },
            { $sort: { "_id.year": 1, "_id.month": 1 } }
        ]);

        const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        const chartData = monthlyData.map(item => ({
            month: `${monthNames[item._id.month - 1]} ${item._id.year}`,
            volume: item.volume,
            fees: item.fees
        }));

        res.status(200).json({
            success: true,
            stats: {
                totalUsers,
                activeEscrowsCount,
                totalVolume,
                totalFees,
                chartData: chartData.length > 0 ? chartData : [
                    { month: "Current", volume: totalVolume, fees: totalFees }
                ]
            }
        });
    } catch (error) {
        console.error("Dashboard Stats Error:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

module.exports = { getDashboardStats };