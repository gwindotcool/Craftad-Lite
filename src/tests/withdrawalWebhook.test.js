
require("./setup.js");

process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";
process.env.PAYSTACK_SECRET_KEY = "test_paystack_secret";

const request = require("supertest");
const crypto = require("crypto");
const mongoose = require("mongoose");
const app = require("../../app");

const User = require("../models/User");
const Wallet = require("../models/Wallet");
const Transaction = require("../models/Transaction");
const {
    requestWithdrawal
} = require("../services/withdrawalService");

const signPayload = (payload) =>
    crypto
        .createHmac("sha512", process.env.PAYSTACK_SECRET_KEY)
        .update(Buffer.from(payload))
        .digest("hex");

const sendWebhook = async (event) => {
    const payload = JSON.stringify(event);

    return request(app)
        .post("/api/webhook/paystack")
        .set("Content-Type", "application/json")
        .set("x-paystack-signature", signPayload(payload))
        .send(payload);
};

describe("Paystack withdrawal webhooks", () => {
    let customer;

    afterEach(() => {
        jest.restoreAllMocks();
    });

    beforeEach(async () => {
        customer = await User.create({
            fullName: "Withdrawal Webhook Customer",
            email: `withdrawal-${new mongoose.Types.ObjectId()}@test.com`,
            password: "password123",
            role: "customer"
        });

        await Wallet.create({
            user: customer._id,
            balance: 10000,
            currency: "NGN"
        });
    });

    const createWithdrawal = async (overrides = {}) => {
        return Transaction.create({
            user: customer._id,
            type: "withdrawal",
            amount: 3000,
            reference: `CRAFTAD-WD-${new mongoose.Types.ObjectId()}`,
            status: "pending",
            description: "Wallet withdrawal",
            paystack: {
                recipientCode: "RCP_test123",
                transferStatus: "pending"
            },
            ...overrides
        });
    };

    it("marks a pending withdrawal successful when transfer.success arrives", async () => {
        const withdrawal = await createWithdrawal();

        const response = await sendWebhook({
            event: "transfer.success",
            data: {
                reference: withdrawal.reference,
                amount: 300000,
                currency: "NGN",
                status: "success",
                transfer_code: "TRF_test123",
                id: 123456
            }
        });

        expect(response.status).toBe(200);

        const updated = await Transaction.findById(withdrawal._id);

        expect(updated.status).toBe("successful");
        expect(updated.paystack.transferStatus).toBe("success");
        expect(updated.paystack.transferCode).toBe("TRF_test123");
        expect(updated.paystack.transferId).toBe(123456);
        expect(updated.paystack.lastWebhookAt).toBeInstanceOf(Date);
    });
    it("preserves webhook-confirmed success when the delayed Paystack API response arrives", async () => {
        await Wallet.updateOne(
            { user: customer._id },
            {
                $set: {
                    bankDetails: {
                        accountName: "Withdrawal Webhook Customer",
                        accountNumber: "0123456789",
                        bankCode: "058",
                        recipientCode: "RCP_test123"
                    }
                }
            }
        );

        let releasePaystackResponse;
        let notifyFetchStarted;

        const fetchStarted = new Promise((resolve) => {
            notifyFetchStarted = resolve;
        });

        const delayedResponse = new Promise((resolve) => {
            releasePaystackResponse = resolve;
        });

        jest.spyOn(global, "fetch").mockImplementation(() => {
            notifyFetchStarted();
            return delayedResponse;
        });

        const withdrawalPromise = requestWithdrawal({
            userId: customer._id.toString(),
            amount: 3000,
            idempotencyKey: "webhook-race-test-001"
        });

        // Wait until Craftad has reserved the funds and called Paystack.
        await fetchStarted;

        const withdrawal = await Transaction.findOne({
            user: customer._id,
            type: "withdrawal",
            idempotencyKey: "webhook-race-test-001"
        });

        expect(withdrawal).not.toBeNull();

        // Paystack confirms the transfer before its original API response arrives.
        const webhookResponse = await sendWebhook({
            event: "transfer.success",
            data: {
                reference: withdrawal.reference,
                amount: 300000,
                currency: "NGN",
                status: "success",
                transfer_code: "TRF_RACE_TEST",
                id: 987654
            }
        });

        expect(webhookResponse.status).toBe(200);

        // Now deliver the older API response claiming the transfer is pending.
        releasePaystackResponse({
            ok: true,
            status: 200,
            json: async () => ({
                status: true,
                message: "Transfer initiated",
                data: {
                    transfer_code: "TRF_RACE_TEST",
                    id: 987654,
                    status: "pending"
                }
            })
        });

        const withdrawalResult = await withdrawalPromise;

        expect(withdrawalResult.status).toBe("successful");
        expect(withdrawalResult.transferStatus).toBe("success");

        const updated = await Transaction.findById(withdrawal._id);

        expect(updated.status).toBe("successful");
        expect(updated.paystack.transferStatus).toBe("success");
    });

    it("refunds a failed withdrawal through the HTTP webhook", async () => {
        const withdrawal = await createWithdrawal();

        const response = await sendWebhook({
            event: "transfer.failed",
            data: {
                reference: withdrawal.reference,
                amount: 300000,
                currency: "NGN",
                status: "failed"
            }
        });

        expect(response.status).toBe(200);

        const updatedWithdrawal = await Transaction.findById(withdrawal._id);
        const wallet = await Wallet.findOne({ user: customer._id });
        const refund = await Transaction.findOne({
            relatedTransaction: withdrawal._id,
            type: "withdrawal_refund"
        });

        expect(updatedWithdrawal.status).toBe("failed");
        expect(updatedWithdrawal.paystack.transferStatus).toBe("failed");
        expect(wallet.balance).toBe(13000);
        expect(refund).not.toBeNull();
        expect(refund.status).toBe("successful");
        expect(refund.amount).toBe(3000);
    });

    it("refunds a previously successful withdrawal when transfer.reversed arrives", async () => {
        const withdrawal = await createWithdrawal({
            status: "successful",
            paystack: {
                recipientCode: "RCP_test123",
                transferStatus: "success"
            }
        });

        const response = await sendWebhook({
            event: "transfer.reversed",
            data: {
                reference: withdrawal.reference,
                amount: 300000,
                currency: "NGN",
                status: "reversed"
            }
        });

        expect(response.status).toBe(200);

        const updatedWithdrawal = await Transaction.findById(withdrawal._id);
        const wallet = await Wallet.findOne({ user: customer._id });
        const refund = await Transaction.findOne({
            relatedTransaction: withdrawal._id,
            type: "withdrawal_refund"
        });

        expect(updatedWithdrawal.status).toBe("failed");
        expect(updatedWithdrawal.paystack.transferStatus).toBe("reversed");
        expect(wallet.balance).toBe(13000);
        expect(refund).not.toBeNull();
        expect(refund.status).toBe("successful");
    });

    it("does not refund the wallet twice when a failed webhook is delivered twice", async () => {
        const withdrawal = await createWithdrawal();

        const event = {
            event: "transfer.failed",
            data: {
                reference: withdrawal.reference,
                amount: 300000,
                currency: "NGN",
                status: "failed"
            }
        };

        const firstResponse = await sendWebhook(event);
        const secondResponse = await sendWebhook(event);

        expect(firstResponse.status).toBe(200);
        expect(secondResponse.status).toBe(200);

        const wallet = await Wallet.findOne({ user: customer._id });
        const refunds = await Transaction.find({
            relatedTransaction: withdrawal._id,
            type: "withdrawal_refund"
        });

        expect(wallet.balance).toBe(13000);
        expect(refunds).toHaveLength(1);
    });

    it("does not mark a withdrawal successful when the Paystack amount is wrong", async () => {
        const withdrawal = await createWithdrawal();

        const response = await sendWebhook({
            event: "transfer.success",
            data: {
                reference: withdrawal.reference,
                amount: 250000,
                currency: "NGN",
                status: "success"
            }
        });

        const updated = await Transaction.findById(withdrawal._id);
        const wallet = await Wallet.findOne({ user: customer._id });

        expect(response.status).toBe(200);
        expect(updated.status).toBe("requires_review");
        expect(updated.paystack.transferStatus).toBe("success");
        expect(wallet.balance).toBe(10000);
    });

    it("does not refund a failed withdrawal when the Paystack amount is wrong", async () => {
        const withdrawal = await createWithdrawal();

        const response = await sendWebhook({
            event: "transfer.failed",
            data: {
                reference: withdrawal.reference,
                amount: 250000,
                currency: "NGN",
                status: "failed"
            }
        });

        const updated = await Transaction.findById(withdrawal._id);
        const wallet = await Wallet.findOne({ user: customer._id });
        const refund = await Transaction.findOne({
            relatedTransaction: withdrawal._id,
            type: "withdrawal_refund"
        });

        expect(response.status).toBe(200);
        expect(updated.status).toBe("requires_review");
        expect(updated.paystack.transferStatus).toBe("failed");
        expect(wallet.balance).toBe(10000);
        expect(refund).toBeNull();
    });

    it("does not refund a reversed withdrawal when the Paystack amount is wrong", async () => {
        const withdrawal = await createWithdrawal({
            status: "successful",
            paystack: {
                recipientCode: "RCP_test123",
                transferStatus: "success"
            }
        });

        const response = await sendWebhook({
            event: "transfer.reversed",
            data: {
                reference: withdrawal.reference,
                amount: 250000,
                currency: "NGN",
                status: "reversed"
            }
        });

        const updated = await Transaction.findById(withdrawal._id);
        const wallet = await Wallet.findOne({ user: customer._id });
        const refund = await Transaction.findOne({
            relatedTransaction: withdrawal._id,
            type: "withdrawal_refund"
        });

        expect(response.status).toBe(200);
        expect(updated.status).toBe("requires_review");
        expect(updated.paystack.transferStatus).toBe("reversed");
        expect(wallet.balance).toBe(10000);
        expect(refund).toBeNull();
    });

    it("rejects a failed transfer webhook with the wrong currency", async () => {
        const withdrawal = await createWithdrawal();

        const response = await sendWebhook({
            event: "transfer.failed",
            data: {
                reference: withdrawal.reference,
                amount: 300000,
                currency: "USD",
                status: "failed"
            }
        });

        const updated = await Transaction.findById(withdrawal._id);
        const wallet = await Wallet.findOne({ user: customer._id });

        expect(response.status).toBe(400);
        expect(updated.status).toBe("pending");
        expect(wallet.balance).toBe(10000);
    });

    it("rejects a failed transfer webhook with the wrong status", async () => {
        const withdrawal = await createWithdrawal();

        const response = await sendWebhook({
            event: "transfer.failed",
            data: {
                reference: withdrawal.reference,
                amount: 300000,
                currency: "NGN",
                status: "success"
            }
        });

        const updated = await Transaction.findById(withdrawal._id);
        const wallet = await Wallet.findOne({ user: customer._id });

        expect(response.status).toBe(400);
        expect(updated.status).toBe("pending");
        expect(wallet.balance).toBe(10000);
    });

    it("does not refund when the Paystack currency is wrong on a reversed transfer", async () => {
        const withdrawal = await createWithdrawal({
            status: "successful",
            paystack: {
                recipientCode: "RCP_test123",
                transferStatus: "success"
            }
        });

        const response = await sendWebhook({
            event: "transfer.reversed",
            data: {
                reference: withdrawal.reference,
                amount: 300000,
                currency: "USD",
                status: "reversed"
            }
        });

        const updated = await Transaction.findById(withdrawal._id);
        const wallet = await Wallet.findOne({ user: customer._id });

        expect(response.status).toBe(400);
        expect(updated.status).toBe("successful");
        expect(wallet.balance).toBe(10000);
    });
});
