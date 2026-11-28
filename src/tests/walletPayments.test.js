
require("./setup.js");

process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";
process.env.PAYSTACK_SECRET_KEY = "test_paystack_secret";

const request = require("supertest");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const crypto = require("crypto");
const app = require("../../app");

const User = require("../models/User");
const Wallet = require("../models/Wallet");
const Transaction = require("../models/Transaction");

const generateToken = (user) =>
    jwt.sign(
        {
            id: user._id,
            _id: user._id,
            userId: user._id,
            role: user.role
        },
        process.env.JWT_SECRET
    );

const signPayload = (payload) =>
    crypto
        .createHmac("sha512", process.env.PAYSTACK_SECRET_KEY)
        .update(Buffer.from(payload))
        .digest("hex");

describe("Paystack wallet payments", () => {
    let customer;
    let customerToken;

    beforeEach(async () => {
        customer = await User.create({
            fullName: "Wallet Test Customer",
            email: "wallet-customer@test.com",
            password: "password123",
            role: "customer"
        });

        customerToken = generateToken(customer);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    const createPendingDeposit = async (overrides = {}) => {
        return Transaction.create({
            user: customer._id,
            type: "wallet_fund",
            amount: 5000,
            reference: `CRAFTAD-${new mongoose.Types.ObjectId()}`,
            status: "pending",
            description: "Paystack Wallet Top-up",
            ...overrides
        });
    };

    const sendWebhook = async (event) => {
        const payload = JSON.stringify(event);

        return request(app)
            .post("/api/webhook/paystack")
            .set("Content-Type", "application/json")
            .set("x-paystack-signature", signPayload(payload))
            .send(payload);
    };

    const successfulChargeEvent = (transaction, overrides = {}) => ({
        event: "charge.success",
        data: {
            reference: transaction.reference,
            amount: Math.round(transaction.amount * 100),
            currency: "NGN",
            status: "success",
            metadata: {
                userId: customer._id.toString(),
                purpose: "wallet_funding"
            },
            ...overrides
        }
    });
    describe("POST /api/wallet/deposit/verify", () => {
        const successfulVerification = (transaction, overrides = {}) => ({
            status: true,
            message: "Verification successful",
            data: {
                reference: transaction.reference,
                amount: Math.round(transaction.amount * 100),
                currency: "NGN",
                status: "success",
                metadata: {
                    userId: customer._id.toString(),
                    purpose: "wallet_funding"
                },
                ...overrides
            }
        });


        it("credits the wallet exactly once when webhook and browser verification arrive simultaneously", async () => {
            const transaction = await createPendingDeposit();

            jest.spyOn(global, "fetch").mockResolvedValue({
                ok: true,
                json: async () => successfulVerification(transaction)
            });

            const webhookRequest = sendWebhook(
                successfulChargeEvent(transaction)
            );

            const verificationRequest = request(app)
                .post("/api/wallet/deposit/verify")
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ reference: transaction.reference });

            const [webhookResponse, verificationResponse] =
                await Promise.all([
                    webhookRequest,
                    verificationRequest
                ]);

            expect(webhookResponse.status).toBe(200);
            expect(verificationResponse.status).toBe(200);
            expect(verificationResponse.body.credited).toBe(true);

            const [updatedTransaction, wallet, creditCount] =
                await Promise.all([
                    Transaction.findById(transaction._id),
                    Wallet.findOne({ user: customer._id }),
                    Transaction.countDocuments({
                        reference: transaction.reference,
                        type: "wallet_fund",
                        status: "successful"
                    })
                ]);

            expect(updatedTransaction.status).toBe("successful");
            expect(wallet.balance).toBe(5000);
            expect(creditCount).toBe(1);
        });

        it("returns the reference and keeps the transaction pending when Paystack initialization times out", async () => {
            jest.spyOn(global, "fetch").mockRejectedValue(
                new Error("Network timeout")
            );

            const response = await request(app)
                .post("/api/wallet/deposit")
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ amount: 5000 });

            expect(response.status).toBe(202);
            expect(response.body.initializationStatus).toBe("unknown");
            expect(response.body.data.reference).toMatch(/^CRAFTAD-/);

            const transaction = await Transaction.findOne({
                reference: response.body.data.reference,
                type: "wallet_fund"
            });

            expect(transaction).not.toBeNull();
            expect(transaction.status).toBe("pending");
            expect(transaction.amount).toBe(5000);

            expect(await Wallet.findOne({ user: customer._id })).toBeNull();
        });

        it("verifies a successful Paystack payment and credits the wallet", async () => {
            const transaction = await createPendingDeposit();

            jest.spyOn(global, "fetch").mockResolvedValue({
                ok: true,
                json: async () => successfulVerification(transaction)
            });

            const response = await request(app)
                .post("/api/wallet/deposit/verify")
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ reference: transaction.reference });

            expect(response.status).toBe(200);
            expect(response.body.credited).toBe(true);

            const [updatedTransaction, wallet] = await Promise.all([
                Transaction.findById(transaction._id),
                Wallet.findOne({ user: customer._id })
            ]);

            expect(updatedTransaction.status).toBe("successful");
            expect(wallet.balance).toBe(5000);
            expect(wallet.currency).toBe("NGN");

            expect(global.fetch).toHaveBeenCalledWith(
                `https://api.paystack.co/transaction/verify/${transaction.reference}`,
                expect.objectContaining({
                    method: "GET",
                    headers: {
                        Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`
                    }
                })
            );
        });

        it("does not credit the wallet when Paystack has not confirmed payment", async () => {
            const transaction = await createPendingDeposit();

            jest.spyOn(global, "fetch").mockResolvedValue({
                ok: true,
                json: async () => ({
                    status: true,
                    data: {
                        reference: transaction.reference,
                        amount: 500000,
                        currency: "NGN",
                        status: "pending",
                        metadata: {
                            userId: customer._id.toString(),
                            purpose: "wallet_funding"
                        }
                    }
                })
            });

            const response = await request(app)
                .post("/api/wallet/deposit/verify")
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ reference: transaction.reference });

            expect(response.status).toBe(200);
            expect(response.body.credited).toBe(false);
            expect(response.body.paymentStatus).toBe("pending");

            expect(
                (await Transaction.findById(transaction._id)).status
            ).toBe("pending");

            expect(await Wallet.findOne({ user: customer._id })).toBeNull();
        });

        it("does not credit the wallet twice when verification is repeated", async () => {
            const transaction = await createPendingDeposit();

            const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue({
                ok: true,
                json: async () => successfulVerification(transaction)
            });

            const firstResponse = await request(app)
                .post("/api/wallet/deposit/verify")
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ reference: transaction.reference });

            const secondResponse = await request(app)
                .post("/api/wallet/deposit/verify")
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ reference: transaction.reference });

            expect(firstResponse.status).toBe(200);
            expect(secondResponse.status).toBe(200);
            expect(firstResponse.body.credited).toBe(true);
            expect(secondResponse.body.credited).toBe(true);

            const wallet = await Wallet.findOne({ user: customer._id });

            expect(wallet.balance).toBe(5000);

            // The second request sees the successful transaction and does not
            // need to contact Paystack again.
            expect(fetchSpy).toHaveBeenCalledTimes(1);
        });

        it("does not allow another customer to verify someone else's payment", async () => {
            const transaction = await createPendingDeposit();

            const anotherCustomer = await User.create({
                fullName: "Unauthorized Customer",
                email: "unauthorized-wallet-customer@test.com",
                password: "password123",
                role: "customer"
            });

            const anotherToken = generateToken(anotherCustomer);
            const fetchSpy = jest.spyOn(global, "fetch");

            const response = await request(app)
                .post("/api/wallet/deposit/verify")
                .set("Authorization", `Bearer ${anotherToken}`)
                .send({ reference: transaction.reference });

            expect(response.status).toBe(404);
            expect(fetchSpy).not.toHaveBeenCalled();
            expect(await Wallet.findOne({ user: customer._id })).toBeNull();
        });

        it("flags a successful Paystack payment with a mismatched amount for review", async () => {
            const transaction = await createPendingDeposit();

            jest.spyOn(global, "fetch").mockResolvedValue({
                ok: true,
                json: async () =>
                    successfulVerification(transaction, {
                        amount: 250000
                    })
            });

            const response = await request(app)
                .post("/api/wallet/deposit/verify")
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ reference: transaction.reference });

            expect(response.status).toBe(200);
            expect(response.body.credited).toBe(false);
            expect(response.body.paymentStatus).toBe("requires_review");

            const updatedTransaction = await Transaction.findById(
                transaction._id
            );

            expect(updatedTransaction.status).toBe("requires_review");
            expect(updatedTransaction.description).toContain(
                "MANUAL REVIEW REQUIRED"
            );

            expect(await Wallet.findOne({ user: customer._id })).toBeNull();
        });

        it("does not double-credit when the webhook arrives after browser verification", async () => {
            const transaction = await createPendingDeposit();

            jest.spyOn(global, "fetch").mockResolvedValue({
                ok: true,
                json: async () => successfulVerification(transaction)
            });

            const verificationResponse = await request(app)
                .post("/api/wallet/deposit/verify")
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ reference: transaction.reference });

            const webhookResponse = await sendWebhook(
                successfulChargeEvent(transaction)
            );

            expect(verificationResponse.status).toBe(200);
            expect(webhookResponse.status).toBe(200);

            const wallet = await Wallet.findOne({ user: customer._id });

            expect(wallet.balance).toBe(5000);
            expect(
                (await Transaction.findById(transaction._id)).status
            ).toBe("successful");
        });
        it("does not double-credit when browser verification follows the webhook", async () => {
            const transaction = await createPendingDeposit();

            // First, Paystack sends the successful webhook.
            const webhookResponse = await sendWebhook(
                successfulChargeEvent(transaction)
            );

            expect(webhookResponse.status).toBe(200);

            // Then the customer verifies the same payment in the browser.
            const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue({
                ok: true,
                json: async () => successfulVerification(transaction)
            });

            const verificationResponse = await request(app)
                .post("/api/wallet/deposit/verify")
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ reference: transaction.reference });

            expect(verificationResponse.status).toBe(200);
            expect(verificationResponse.body.credited).toBe(true);

            const [updatedTransaction, wallet] = await Promise.all([
                Transaction.findById(transaction._id),
                Wallet.findOne({ user: customer._id })
            ]);

            expect(updatedTransaction.status).toBe("successful");
            expect(wallet.balance).toBe(5000);

            // Browser verification should not need to call Paystack again
            // because the transaction has already been processed.
            expect(fetchSpy).not.toHaveBeenCalled();
        });
    });

    describe("POST /api/wallet/deposit", () => {
        it("initializes payment and creates a pending transaction without crediting the wallet", async () => {
            jest.spyOn(global, "fetch").mockResolvedValue({
                ok: true,
                json: async () => ({
                    status: true,
                    message: "Authorization URL created",
                    data: {
                        authorization_url: "https://checkout.paystack.com/test",
                        access_code: "test_access_code"
                    }
                })
            });

            const response = await request(app)
                .post("/api/wallet/deposit")
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ amount: 5000 });

            expect(response.status).toBe(201);
            expect(response.body.success).toBe(true);

            expect(response.body.data).toMatchObject({
                authorizationUrl: "https://checkout.paystack.com/test",
                accessCode: "test_access_code",
                amount: 5000,
                currency: "NGN"
            });

            expect(response.body.data.reference).toMatch(/^CRAFTAD-/);

            const transaction = await Transaction.findOne({
                reference: response.body.data.reference
            });

            expect(transaction).toBeTruthy();
            expect(transaction.user.toString()).toBe(customer._id.toString());
            expect(transaction.type).toBe("wallet_fund");
            expect(transaction.amount).toBe(5000);
            expect(transaction.status).toBe("pending");

            // Initializing payment must never credit the wallet.
            const wallet = await Wallet.findOne({ user: customer._id });
            expect(wallet).toBeNull();

            // Verify that the server, not the client, supplied the reference.
            const fetchCall = global.fetch.mock.calls[0];
            const paystackBody = JSON.parse(fetchCall[1].body);

            expect(paystackBody.email).toBe(customer.email);
            expect(paystackBody.amount).toBe(500000);
            expect(paystackBody.currency).toBe("NGN");
            expect(paystackBody.reference).toBe(response.body.data.reference);
            expect(paystackBody.metadata.userId).toBe(customer._id.toString());
            expect(paystackBody.metadata.purpose).toBe("wallet_funding");
        });

        it("does not initialize payment for an invalid amount", async () => {
            const fetchSpy = jest.spyOn(global, "fetch");

            const response = await request(app)
                .post("/api/wallet/deposit")
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ amount: 0 });

            expect(response.status).toBe(400);
            expect(fetchSpy).not.toHaveBeenCalled();

            expect(
                await Transaction.countDocuments({ type: "wallet_fund" })
            ).toBe(0);
        });

        it("does not accept a client-supplied payment reference", async () => {
            jest.spyOn(global, "fetch").mockResolvedValue({
                ok: true,
                json: async () => ({
                    status: true,
                    data: {
                        authorization_url: "https://checkout.paystack.com/test",
                        access_code: "test_access_code"
                    }
                })
            });

            const response = await request(app)
                .post("/api/wallet/deposit")
                .set("Authorization", `Bearer ${customerToken}`)
                .send({
                    amount: 5000,
                    reference: "CLIENT-MANUFACTURED-REFERENCE"
                });

            expect(response.status).toBe(201);
            expect(response.body.data.reference)
                .not.toBe("CLIENT-MANUFACTURED-REFERENCE");

            expect(
                await Transaction.findOne({
                    reference: "CLIENT-MANUFACTURED-REFERENCE"
                })
            ).toBeNull();
        });
    });

    describe("POST /api/webhook/paystack — charge.success", () => {
        it("credits the matching wallet and marks the pending transaction successful", async () => {
            const transaction = await createPendingDeposit();

            const response = await sendWebhook(
                successfulChargeEvent(transaction)
            );

            expect(response.status).toBe(200);

            const [updatedTransaction, wallet] = await Promise.all([
                Transaction.findById(transaction._id),
                Wallet.findOne({ user: customer._id })
            ]);

            expect(updatedTransaction.status).toBe("successful");
            expect(wallet).toBeTruthy();
            expect(wallet.balance).toBe(5000);
            expect(wallet.currency).toBe("NGN");
        });

        it("does not credit the wallet twice when Paystack sends the same event again", async () => {
            const transaction = await createPendingDeposit();

            const event = successfulChargeEvent(transaction);

            const firstResponse = await sendWebhook(event);
            const secondResponse = await sendWebhook(event);

            expect(firstResponse.status).toBe(200);
            expect(secondResponse.status).toBe(200);

            const wallet = await Wallet.findOne({ user: customer._id });
            const updatedTransaction = await Transaction.findById(
                transaction._id
            );

            expect(wallet.balance).toBe(5000);
            expect(updatedTransaction.status).toBe("successful");

            expect(
                await Transaction.countDocuments({
                    reference: transaction.reference
                })
            ).toBe(1);
        });

        it("does not credit the wallet when the payment amount does not match", async () => {
            const transaction = await createPendingDeposit();

            const response = await sendWebhook(
                successfulChargeEvent(transaction, {
                    amount: 250000
                })
            );

            expect(response.status).toBe(200);

            const updatedTransaction = await Transaction.findById(
                transaction._id
            );

            const wallet = await Wallet.findOne({ user: customer._id });

            expect(updatedTransaction.status).toBe("requires_review");
            expect(updatedTransaction.description).toContain(
                "MANUAL REVIEW REQUIRED"
            );
            expect(wallet).toBeNull();
        });

        it("does not credit the wallet when metadata identifies a different user", async () => {
            const anotherCustomer = await User.create({
                fullName: "Another Customer",
                email: "another-wallet-customer@test.com",
                password: "password123",
                role: "customer"
            });

            const transaction = await createPendingDeposit();

            const response = await sendWebhook(
                successfulChargeEvent(transaction, {
                    metadata: {
                        userId: anotherCustomer._id.toString(),
                        purpose: "wallet_funding"
                    }
                })
            );

            expect(response.status).toBe(200);

            const updatedTransaction = await Transaction.findById(
                transaction._id
            );
            expect(updatedTransaction.status).toBe("requires_review");
            expect(updatedTransaction.description).toContain(
                "MANUAL REVIEW REQUIRED"
            );
            expect(await Wallet.findOne({ user: customer._id })).toBeNull();
            expect(await Wallet.findOne({ user: anotherCustomer._id })).toBeNull();
        });

        it("does not create a wallet credit when no pending transaction exists", async () => {
            const response = await sendWebhook({
                event: "charge.success",
                data: {
                    reference: "UNKNOWN-REFERENCE",
                    amount: 500000,
                    currency: "NGN",
                    status: "success",
                    metadata: {
                        userId: customer._id.toString(),
                        purpose: "wallet_funding"
                    }
                }
            });

            expect(response.status).toBe(200);
            expect(await Wallet.findOne({ user: customer._id })).toBeNull();
            expect(
                await Transaction.countDocuments({ type: "wallet_fund" })
            ).toBe(0);
        });

        it("rejects an invalid Paystack signature", async () => {
            const transaction = await createPendingDeposit();

            const payload = JSON.stringify(
                successfulChargeEvent(transaction)
            );

            const response = await request(app)
                .post("/api/webhook/paystack")
                .set("Content-Type", "application/json")
                .set("x-paystack-signature", "invalid-signature")
                .send(payload);

            expect(response.status).toBe(400);

            const updatedTransaction = await Transaction.findById(
                transaction._id
            );

            expect(updatedTransaction.status).toBe("pending");
            expect(await Wallet.findOne({ user: customer._id })).toBeNull();
        });

        it("returns 500 when database processing fails so Paystack can retry", async () => {
            const transaction = await createPendingDeposit();

            jest.spyOn(Transaction, "findOne").mockImplementation(() => {
                throw new Error("Simulated database failure");
            });

            const response = await sendWebhook(
                successfulChargeEvent(transaction)
            );

            expect(response.status).toBe(500);
            expect(await Wallet.findOne({ user: customer._id })).toBeNull();
        });
    });
});
