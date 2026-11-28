require("./setup.js");
const mongoose = require("mongoose");

const Wallet = require("../models/Wallet");
const Transaction = require("../models/Transaction");
const {
    refundWithdrawal
} = require("../services/withdrawalRefundService");

describe("Withdrawal Refund Service", () => {
    const amount = 5000;

    const createWithdrawal = async ({
                                        status = "pending",
                                        reference = "CRAFTAD-WD-TEST-001"
                                    } = {}) => {
        const userId = new mongoose.Types.ObjectId();

        await Wallet.create({
            user: userId,
            balance: 10000,
            currency: "NGN"
        });

        const withdrawal = await Transaction.create({
            user: userId,
            type: "withdrawal",
            amount,
            reference,
            status,
            description: "Test withdrawal",
            paystack: {
                transferStatus: status === "successful"
                    ? "success"
                    : "pending"
            }
        });

        return { userId, withdrawal };
    };

    test("refunds a failed withdrawal exactly once", async () => {
        const { userId, withdrawal } = await createWithdrawal();

        const result = await refundWithdrawal({
            reference: withdrawal.reference,
            transferStatus: "failed",
            amount: amount * 100,
            currency: "NGN"
        });

        const wallet = await Wallet.findOne({ user: userId });
        const updatedWithdrawal = await Transaction.findById(withdrawal._id);
        const refund = await Transaction.findOne({
            relatedTransaction: withdrawal._id,
            type: "withdrawal_refund"
        });

        expect(result.refunded).toBe(true);
        expect(wallet.balance).toBe(15000);
        expect(updatedWithdrawal.status).toBe("failed");
        expect(updatedWithdrawal.paystack.transferStatus).toBe("failed");

        expect(refund).not.toBeNull();
        expect(refund.amount).toBe(amount);
        expect(refund.status).toBe("successful");
    });

    test("refunds a previously successful reversed withdrawal", async () => {
        const { userId, withdrawal } = await createWithdrawal({
            status: "successful",
            reference: "CRAFTAD-WD-TEST-002"
        });

        const result = await refundWithdrawal({
            reference: withdrawal.reference,
            transferStatus: "reversed",
            amount: amount * 100,
            currency: "NGN"
        });

        const wallet = await Wallet.findOne({ user: userId });
        const updatedWithdrawal = await Transaction.findById(withdrawal._id);

        expect(result.refunded).toBe(true);
        expect(wallet.balance).toBe(15000);
        expect(updatedWithdrawal.status).toBe("failed");
        expect(updatedWithdrawal.paystack.transferStatus).toBe("reversed");
    });

    test("refunds a pending withdrawal when its transfer is reversed", async () => {
        const { userId, withdrawal } = await createWithdrawal({
            reference: "CRAFTAD-WD-TEST-003"
        });

        const result = await refundWithdrawal({
            reference: withdrawal.reference,
            transferStatus: "reversed",
            amount: amount * 100,
            currency: "NGN"
        });

        const wallet = await Wallet.findOne({ user: userId });

        expect(result.refunded).toBe(true);
        expect(wallet.balance).toBe(15000);
    });

    test("does not refund the same withdrawal twice", async () => {
        const { userId, withdrawal } = await createWithdrawal({
            reference: "CRAFTAD-WD-TEST-004"
        });

        await refundWithdrawal({
            reference: withdrawal.reference,
            transferStatus: "failed",
            amount: amount * 100,
            currency: "NGN"
        });

        const secondResult = await refundWithdrawal({
            reference: withdrawal.reference,
            transferStatus: "failed",
            amount: amount * 100,
            currency: "NGN"
        });

        const wallet = await Wallet.findOne({ user: userId });

        const refunds = await Transaction.find({
            relatedTransaction: withdrawal._id,
            type: "withdrawal_refund"
        });

        expect(secondResult.refunded).toBe(false);
        expect(secondResult.duplicate).toBe(true);
        expect(wallet.balance).toBe(15000);
        expect(refunds).toHaveLength(1);
    });

    test("does not refund a successful withdrawal for a failed event", async () => {
        const { userId, withdrawal } = await createWithdrawal({
            status: "successful",
            reference: "CRAFTAD-WD-TEST-005"
        });

        const result = await refundWithdrawal({
            reference: withdrawal.reference,
            transferStatus: "failed",
            amount: amount * 100,
            currency: "NGN"
        });

        const wallet = await Wallet.findOne({ user: userId });
        const updatedWithdrawal = await Transaction.findById(withdrawal._id);

        expect(result.refunded).toBe(false);
        expect(result.ignored).toBe(true);
        expect(wallet.balance).toBe(10000);
        expect(updatedWithdrawal.status).toBe("successful");

        const refundCount = await Transaction.countDocuments({
            relatedTransaction: withdrawal._id,
            type: "withdrawal_refund"
        });

        expect(refundCount).toBe(0);
    });

    test("rolls back the refund if the wallet does not exist", async () => {
        const userId = new mongoose.Types.ObjectId();

        const withdrawal = await Transaction.create({
            user: userId,
            type: "withdrawal",
            amount,
            reference: "CRAFTAD-WD-TEST-006",
            status: "pending"
        });

        await expect(
            refundWithdrawal({
                reference: withdrawal.reference,
                transferStatus: "failed",
                amount: amount * 100,
                currency: "NGN"
            })
        ).rejects.toThrow("Wallet not found while refunding withdrawal.");

        const updatedWithdrawal = await Transaction.findById(withdrawal._id);

        expect(updatedWithdrawal.status).toBe("pending");

        const refundCount = await Transaction.countDocuments({
            relatedTransaction: withdrawal._id,
            type: "withdrawal_refund"
        });

        expect(refundCount).toBe(0);
    });
});
