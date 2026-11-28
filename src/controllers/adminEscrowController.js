
const Escrow = require("../models/Escrow");

// @desc    Get all escrows for admin oversight
const getAllEscrows = async (req, res) => {
    try {
        const escrows = await Escrow.find({})
            .populate({
                path: "job",
                select: "title",
                strictPopulate: false
            })
            .populate({
                path: "client",
                select: "name email fullName",
                strictPopulate: false
            })
            .populate({
                path: "artisan",
                select: "name email fullName",
                strictPopulate: false
            })
            .sort({ createdAt: -1 });

        return res.status(200).json({
            success: true,
            count: escrows.length,
            escrows
        });
    } catch (error) {
        console.error("Error in getAllEscrows:", error);

        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

module.exports = { getAllEscrows };
