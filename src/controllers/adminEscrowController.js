const Escrow = require("../models/Escrow");
const Wallet = require("../models/Wallet");

// @desc    Get all escrows for admin oversight
const getAllEscrows = async (req, res) => {
    try {
        const escrows = await Escrow.find({})
            .populate("job", "title")
            .populate("customer", "name email")
            .populate("artisan", "name email")
            .sort({ createdAt: -1 });

        res.status(200).json({ success: true, count: escrows.length, escrows });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Admin force release escrow to artisan
const adminReleaseEscrow = async (req, res) => {
    try {
        const escrow = await Escrow.findById(req.params.id);
        if (!escrow || escrow.status !== "funded") {
            return res.status(404).json({ success: false, message: "Active funded escrow not found" });
        }

        const artisanWallet = await Wallet.findOne({ user: escrow.artisan });
        if (artisanWallet) {
            artisanWallet.balance += escrow.netPayout;
            await artisanWallet.save();
        }

        escrow.status = "released";
        await escrow.save();

        res.status(200).json({ success: true, message: "Escrow force-released to artisan by admin." });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Admin refund escrow to customer
const adminRefundEscrow = async (req, res) => {
    try {
        const escrow = await Escrow.findById(req.params.id);
        if (!escrow || !["funded", "disputed"].includes(escrow.status)) {
            return res.status(404).json({ success: false, message: "Valid escrow not found for refund" });
        }

        const customerWallet = await Wallet.findOne({ user: escrow.customer });
        if (customerWallet) {
            customerWallet.balance += escrow.amount;
            await customerWallet.save();
        }

        escrow.status = "refunded";
        await escrow.save();

        res.status(200).json({ success: true, message: "Escrow refunded to customer by admin." });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

module.exports = { getAllEscrows, adminReleaseEscrow, adminRefundEscrow };