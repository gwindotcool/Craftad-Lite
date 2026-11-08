const Escrow = require("../models/Escrow");
const Wallet = require("../models/Wallet");

// @desc    Get all escrows for admin oversight
const getAllEscrows = async (req, res) => {
    try {
        const escrows = await Escrow.find({})
            .populate({ path: "job", select: "title", strictPopulate: false })
            .populate({ path: "client", select: "name email fullName", strictPopulate: false })
            .populate({ path: "artisan", select: "name email fullName", strictPopulate: false })
            .sort({ createdAt: -1 });

        res.status(200).json({ success: true, count: escrows.length, escrows });
    } catch (error) {
        console.error("🔥 Error in getAllEscrows:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

const adminReleaseEscrow = async (req, res) => {
    try {
        const escrow = await Escrow.findById(req.params.id);
        if (!escrow || escrow.escrowStatus !== "HELD") {
            return res.status(404).json({ success: false, message: "Active held escrow not found" });
        }

        const artisanWallet = await Wallet.findOne({ user: escrow.artisan });
        if (artisanWallet) {
            const netPayout = escrow.amount - escrow.platformFee;
            artisanWallet.balance += netPayout;
            await artisanWallet.save();
        }

        escrow.escrowStatus = "FORCED_RELEASED";
        await escrow.save();

        res.status(200).json({ success: true, message: "Escrow force-released to artisan by admin." });
    } catch (error) {
        console.error("🔥 Error in adminReleaseEscrow:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

const adminRefundEscrow = async (req, res) => {
    try {
        const escrow = await Escrow.findById(req.params.id);
        if (!escrow || !["HELD", "DISPUTED"].includes(escrow.escrowStatus)) {
            return res.status(404).json({ success: false, message: "Valid escrow not found for refund" });
        }

        const clientWallet = await Wallet.findOne({ user: escrow.client });
        if (clientWallet) {
            clientWallet.balance += escrow.amount;
            await clientWallet.save();
        }

        escrow.escrowStatus = "REFUNDED";
        await escrow.save();

        res.status(200).json({ success: true, message: "Escrow refunded to client by admin." });
    } catch (error) {
        console.error("🔥 Error in adminRefundEscrow:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

module.exports = { getAllEscrows, adminReleaseEscrow, adminRefundEscrow };