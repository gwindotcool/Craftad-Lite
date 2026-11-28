
require("./setup.js");

const mongoose = require("mongoose");

const Wallet = require("../models/Wallet");
const Transaction = require("../models/Transaction");

const {
    requestWithdrawal
} = require("../services/withdrawalService");

describe("Withdrawal Service Idempotency", () => {
    let userId;

    const amount = 5000;
    const idempotencyKey = "withdrawal-test-key-001";

    beforeEach(async () => {
        process.env.PAYSTACK_SECRET_KEY = "test_paystack_secret";

        userId = new mongoose.Types.ObjectId();

        await Wallet.create({
            user: userId,
            balance: 20000,
            currency: "NGN",
            bankDetails: {
                accountName: "Test Customer",
                accountNumber: "0123456789",
                bankCode: "058",
                recipientCode: "RCP_test123"
            }
        });
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    const successfulPaystackResponse = () => ({
        ok: true,
        status: 200,
        json: async () => ({
            status: true,
            message: "Transfer initiated",
            data: {
                transfer_code: "TRF_test123",
                id: 12345,
                status: "pending"
            }
        })
    });

    const submitWithdrawal = (overrides = {}) => {
        return requestWithdrawal({
            userId,
            amount,
            idempotencyKey,
            ...overrides
        });
    };

    test("creates a withdrawal and deducts the wallet once", async () => {
        const fetchSpy = jest
            .spyOn(global, "fetch")
            .mockResolvedValue(successfulPaystackResponse());

        const result = await submitWithdrawal();

        const wallet = await Wallet.findOne({ user: userId });

        const transactions = await Transaction.find({
            user: userId,
            type: "withdrawal"
        });

        expect(result.status).toBe("pending");
        expect(result.idempotentReplay).toBe(false);
        expect(result.reference).toMatch(/^craftad-wd-[a-f0-9]{32}$/);

        expect(wallet.balance).toBe(15000);
        expect(transactions).toHaveLength(1);

        expect(transactions[0].idempotencyKey)
            .toBe(idempotencyKey);

        expect(transactions[0].requestHash).toBeTruthy();

        expect(fetchSpy).toHaveBeenCalledTimes(1);

        const paystackBody = JSON.parse(
            fetchSpy.mock.calls[0][1].body
        );

        expect(paystackBody.amount).toBe(500000);
        expect(paystackBody.recipient).toBe("RCP_test123");
        expect(paystackBody.reference).toBe(result.reference);
    });

    test("returns the original withdrawal for a repeated key and amount", async () => {
        const fetchSpy = jest
            .spyOn(global, "fetch")
            .mockResolvedValue(successfulPaystackResponse());

        const firstResult = await submitWithdrawal();
        const secondResult = await submitWithdrawal();

        const wallet = await Wallet.findOne({ user: userId });

        const transactions = await Transaction.find({
            user: userId,
            type: "withdrawal"
        });

        expect(secondResult.idempotentReplay).toBe(true);
        expect(secondResult.reference).toBe(firstResult.reference);

        expect(wallet.balance).toBe(15000);
        expect(transactions).toHaveLength(1);

        expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    test("rejects reuse of a key with a different amount", async () => {
        const fetchSpy = jest
            .spyOn(global, "fetch")
            .mockResolvedValue(successfulPaystackResponse());

        await submitWithdrawal();

        await expect(
            submitWithdrawal({ amount: 7000 })
        ).rejects.toMatchObject({
            statusCode: 409
        });

        const wallet = await Wallet.findOne({ user: userId });

        expect(wallet.balance).toBe(15000);

        expect(
            await Transaction.countDocuments({
                user: userId,
                type: "withdrawal"
            })
        ).toBe(1);

        expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    test("does not initiate another transfer after an ambiguous Paystack timeout", async () => {
        const fetchSpy = jest
            .spyOn(global, "fetch")
            .mockRejectedValue(new Error("Network timeout"));

        const firstResult = await submitWithdrawal();

        expect(firstResult.status).toBe("pending");
        expect(firstResult.idempotentReplay).toBe(false);

        const secondResult = await submitWithdrawal();

        const wallet = await Wallet.findOne({ user: userId });

        expect(secondResult.idempotentReplay).toBe(true);
        expect(secondResult.reference).toBe(firstResult.reference);

        expect(wallet.balance).toBe(15000);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    test("handles concurrent requests with the same key without duplicate deductions", async () => {
        const fetchSpy = jest
            .spyOn(global, "fetch")
            .mockResolvedValue(successfulPaystackResponse());

        const results = await Promise.all([
            submitWithdrawal(),
            submitWithdrawal()
        ]);

        const wallet = await Wallet.findOne({ user: userId });

        const transactions = await Transaction.find({
            user: userId,
            type: "withdrawal"
        });

        expect(wallet.balance).toBe(15000);
        expect(transactions).toHaveLength(1);

        expect(results[0].reference).toBe(results[1].reference);

        expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    test("rejects a withdrawal without an idempotency key", async () => {
        const fetchSpy = jest.spyOn(global, "fetch");

        await expect(
            requestWithdrawal({
                userId,
                amount
            })
        ).rejects.toMatchObject({
            statusCode: 400
        });

        const wallet = await Wallet.findOne({ user: userId });

        expect(wallet.balance).toBe(20000);

        expect(
            await Transaction.countDocuments({
                user: userId,
                type: "withdrawal"
            })
        ).toBe(0);

        expect(fetchSpy).not.toHaveBeenCalled();
    });
});
