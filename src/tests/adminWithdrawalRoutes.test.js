
require("./setup.js");

process.env.JWT_SECRET = "test_secret";
process.env.NODE_ENV = "test";

const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../../app");
const Wallet = require("../models/Wallet");
const User = require("../models/User");
const Admin = require("../models/Admin");
const Transaction = require("../models/Transaction");

const createUser = async (role, email) => {
    return User.create({
        fullName: role === "artisan" ? "Test Artisan" : "Test Customer",
        email,
        password: "Password123!",
        role
    });
};

const createAdmin = async (role) => {
    const admin = await Admin.create({
        name: "Test Admin",
        email: `${role}@example.com`,
        password: "Password123!",
        role
    });

    const token = jwt.sign(
        { id: admin._id, role: admin.role },
        process.env.JWT_SECRET
    );
    process.env.PAYSTACK_SECRET_KEY = "test_paystack_secret";

    return { admin, token };
};

const createTransaction = async (user, overrides = {}) => {
    return Transaction.create({
        user: user._id,
        type: "withdrawal",
        amount: 5000,
        reference: `CRAFTAD-WD-${Math.random().toString(16).slice(2)}`,
        status: "pending",
        description: "Withdrawal request",
        paystack: {
            recipientCode: "RCP_PRIVATE_SECRET",
            transferCode: "TRF_PRIVATE_SECRET",
            transferId: 123456,
            transferStatus: "pending"
        },
        ...overrides
    });
};

describe("Admin Withdrawal Routes", () => {
    let artisan;
    let customer;

    afterEach(() => {
        jest.restoreAllMocks();
    });

    beforeEach(async () => {
        artisan = await createUser("artisan", "artisan@example.com");
        customer = await createUser("customer", "customer@example.com");
    });

    describe("GET /api/admin/transactions/withdrawals", () => {
        it("rejects requests without an admin token", async () => {
            const response = await request(app)
                .get("/api/admin/transactions/withdrawals");

            expect(response.status).toBe(401);
        });

        it("rejects ordinary user tokens", async () => {
            const token = jwt.sign(
                { id: artisan._id, role: "artisan" },
                process.env.JWT_SECRET
            );

            const response = await request(app)
                .get("/api/admin/transactions/withdrawals")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(401);
        });

        it("allows a moderator to view withdrawals without exposing private Paystack fields", async () => {
            await createTransaction(artisan);

            const { token } = await createAdmin("moderator");

            const response = await request(app)
                .get("/api/admin/transactions/withdrawals")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.count).toBe(1);
            expect(response.body.withdrawals).toHaveLength(1);

            const withdrawal = response.body.withdrawals[0];

            expect(withdrawal.user.fullName).toBe("Test Artisan");
            expect(withdrawal.user.email).toBe("artisan@example.com");
            expect(withdrawal.user.role).toBe("artisan");
            expect(withdrawal.status).toBe("pending");
            expect(withdrawal.paystack.transferStatus).toBe("pending");

            expect(withdrawal.paystack.recipientCode).toBeUndefined();
            expect(withdrawal.paystack.transferCode).toBeUndefined();
            expect(withdrawal.paystack.transferId).toBeUndefined();

            expect(withdrawal.idempotencyKey).toBeUndefined();
            expect(withdrawal.requestHash).toBeUndefined();

            expect(JSON.stringify(withdrawal)).not.toContain(
                "RCP_PRIVATE_SECRET"
            );
            expect(JSON.stringify(withdrawal)).not.toContain(
                "TRF_PRIVATE_SECRET"
            );
        });

        it("allows a super admin to view withdrawal records", async () => {
            await createTransaction(artisan);

            const { token } = await createAdmin("super_admin");

            const response = await request(app)
                .get("/api/admin/transactions/withdrawals")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.count).toBe(1);
        });

        it("returns only withdrawal transactions", async () => {
            await createTransaction(artisan);

            await createTransaction(customer, {
                type: "wallet_fund",
                reference: "CRAFTAD-FUND-001"
            });

            const { token } = await createAdmin("moderator");

            const response = await request(app)
                .get("/api/admin/transactions/withdrawals")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.count).toBe(1);
            expect(response.body.withdrawals[0].type).toBe("withdrawal");
        });

        it("filters withdrawals by status", async () => {
            await createTransaction(artisan, {
                reference: "CRAFTAD-WD-PENDING",
                status: "pending"
            });

            await createTransaction(customer, {
                reference: "CRAFTAD-WD-REVIEW",
                status: "requires_review"
            });

            const { token } = await createAdmin("moderator");

            const response = await request(app)
                .get("/api/admin/transactions/withdrawals?status=requires_review")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.count).toBe(1);
            expect(response.body.withdrawals[0].reference).toBe(
                "CRAFTAD-WD-REVIEW"
            );
        });

        it("supports pagination", async () => {
            await createTransaction(artisan, {
                reference: "CRAFTAD-WD-PAGE-1"
            });

            await createTransaction(customer, {
                reference: "CRAFTAD-WD-PAGE-2"
            });

            const { token } = await createAdmin("moderator");

            const response = await request(app)
                .get("/api/admin/transactions/withdrawals?page=1&limit=1")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.count).toBe(2);
            expect(response.body.withdrawals).toHaveLength(1);
            expect(response.body.pagination).toMatchObject({
                page: 1,
                limit: 1,
                total: 2,
                totalPages: 2
            });
        });

        it("searches by user email", async () => {
            await createTransaction(artisan);
            await createTransaction(customer);

            const { token } = await createAdmin("moderator");

            const response = await request(app)
                .get("/api/admin/transactions/withdrawals?search=artisan@example.com")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.count).toBe(1);
            expect(response.body.withdrawals[0].user.email).toBe(
                "artisan@example.com"
            );
        });

        it("rejects an unsupported withdrawal status", async () => {
            const { token } = await createAdmin("moderator");

            const response = await request(app)
                .get("/api/admin/transactions/withdrawals?status=processing")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(400);
        });
    });
    describe("POST /api/admin/transactions/withdrawals/:reference/reconcile", () => {
        const verifyPaystackTransfer = (
            reference,
            overrides = {}
        ) => ({
            ok: true,
            status: 200,
            json: async () => ({
                status: true,
                message: "Transfer retrieved",
                data: {
                    reference,
                    amount: 500000,
                    currency: "NGN",
                    status: "success",
                    transfer_code: "TRF_VERIFIED",
                    id: 987654,
                    ...overrides
                }
            })
        });

        const reconcile = (token, reference) =>
            request(app)
                .post(
                    `/api/admin/transactions/withdrawals/${encodeURIComponent(reference)}/reconcile`
                )
                .set("Authorization", `Bearer ${token}`);

        it("prevents moderators from reconciling withdrawals", async () => {
            const withdrawal = await createTransaction(artisan, {
                status: "requires_review"
            });

            const { token } = await createAdmin("moderator");
            const fetchSpy = jest.spyOn(global, "fetch");

            const response = await reconcile(token, withdrawal.reference);

            expect(response.status).toBe(403);
            expect(fetchSpy).not.toHaveBeenCalled();
            expect(
                (await Transaction.findById(withdrawal._id)).status
            ).toBe("requires_review");
        });

        it("marks a verified successful withdrawal successful without crediting the wallet again", async () => {
            const withdrawal = await createTransaction(artisan, {
                status: "requires_review",
                reference: "CRAFTAD-WD-RECONCILE-SUCCESS"
            });

            await Wallet.create({
                user: artisan._id,
                balance: 7000,
                currency: "NGN"
            });

            const fetchSpy = jest.spyOn(global, "fetch")
                .mockResolvedValue(
                    verifyPaystackTransfer(withdrawal.reference)
                );

            const { token } = await createAdmin("super_admin");

            const response = await reconcile(token, withdrawal.reference);

            const updated = await Transaction.findById(withdrawal._id);
            const wallet = await Wallet.findOne({ user: artisan._id });

            expect(response.status).toBe(200);
            expect(response.body.reconciled).toBe(true);
            expect(response.body.status).toBe("successful");

            expect(updated.status).toBe("successful");
            expect(updated.paystack.transferStatus).toBe("success");
            expect(updated.paystack.lastVerifiedAt).toBeInstanceOf(Date);

            expect(wallet.balance).toBe(7000);

            expect(fetchSpy).toHaveBeenCalledWith(
                `https://api.paystack.co/transfer/verify/${withdrawal.reference}`,
                expect.objectContaining({
                    method: "GET",
                    headers: {
                        Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`
                    }
                })
            );

            expect(
                await Transaction.countDocuments({
                    type: "withdrawal_refund",
                    relatedTransaction: withdrawal._id
                })
            ).toBe(0);
        });
        it("reconciles a pending withdrawal confirmed successful by Paystack", async () => {
            const withdrawal = await createTransaction(artisan, {
                status: "pending",
                reference: "CRAFTAD-WD-PENDING-SUCCESS"
            });

            await Wallet.create({
                user: artisan._id,
                balance: 7000,
                currency: "NGN"
            });

            jest.spyOn(global, "fetch").mockResolvedValue(
                verifyPaystackTransfer(withdrawal.reference)
            );

            const { token } = await createAdmin("super_admin");

            const response = await reconcile(token, withdrawal.reference);

            const updated = await Transaction.findById(withdrawal._id);
            const wallet = await Wallet.findOne({ user: artisan._id });

            expect(response.status).toBe(200);
            expect(response.body.reconciled).toBe(true);
            expect(response.body.status).toBe("successful");

            expect(updated.status).toBe("successful");
            expect(updated.paystack.transferStatus).toBe("success");

            // The original withdrawal already reserved the funds.
            // Successful reconciliation must not debit the wallet again.
            expect(wallet.balance).toBe(7000);

            expect(
                await Transaction.countDocuments({
                    type: "withdrawal_refund",
                    relatedTransaction: withdrawal._id
                })
            ).toBe(0);
        });
        it("refunds a pending withdrawal when Paystack confirms it failed", async () => {
            const withdrawal = await createTransaction(artisan, {
                status: "pending",
                reference: "CRAFTAD-WD-PENDING-FAILED"
            });

            await Wallet.create({
                user: artisan._id,
                balance: 7000,
                currency: "NGN"
            });

            jest.spyOn(global, "fetch").mockResolvedValue(
                verifyPaystackTransfer(withdrawal.reference, {
                    status: "failed"
                })
            );

            const { token } = await createAdmin("super_admin");

            const response = await reconcile(token, withdrawal.reference);

            const repeatResponse = await reconcile(token, withdrawal.reference);

            const updated = await Transaction.findById(withdrawal._id);
            const wallet = await Wallet.findOne({ user: artisan._id });

            expect(response.status).toBe(200);
            expect(response.body.refunded).toBe(true);

            expect(updated.status).toBe("failed");
            expect(updated.paystack.transferStatus).toBe("failed");

            expect(wallet.balance).toBe(12000);

            expect(
                await Transaction.countDocuments({
                    type: "withdrawal_refund",
                    relatedTransaction: withdrawal._id
                })
            ).toBe(1);

            expect(repeatResponse.status).toBe(200);
            expect(repeatResponse.body.alreadyResolved).toBe(true);
            expect(repeatResponse.body.status).toBe("failed");

            expect(wallet.balance).toBe(12000);
            expect(fetch).toHaveBeenCalledTimes(1);
        });

        it("refunds a verified failed withdrawal from requires_review exactly once", async () => {
            const withdrawal = await createTransaction(artisan, {
                status: "requires_review",
                reference: "CRAFTAD-WD-RECONCILE-FAILED"
            });

            await Wallet.create({
                user: artisan._id,
                balance: 7000,
                currency: "NGN"
            });

            jest.spyOn(global, "fetch").mockResolvedValue(
                verifyPaystackTransfer(withdrawal.reference, {
                    status: "failed"
                })
            );

            const { token } = await createAdmin("super_admin");

            const response = await reconcile(token, withdrawal.reference);

            const updated = await Transaction.findById(withdrawal._id);
            const wallet = await Wallet.findOne({ user: artisan._id });
            const refund = await Transaction.findOne({
                relatedTransaction: withdrawal._id,
                type: "withdrawal_refund"
            });

            expect(response.status).toBe(200);
            expect(response.body.refunded).toBe(true);

            expect(updated.status).toBe("failed");
            expect(updated.paystack.transferStatus).toBe("failed");

            expect(wallet.balance).toBe(12000);
            expect(refund).not.toBeNull();
            expect(refund.amount).toBe(5000);
            expect(refund.status).toBe("successful");

        });

        it("refunds a verified reversed withdrawal from requires_review", async () => {
            const withdrawal = await createTransaction(artisan, {
                status: "requires_review",
                reference: "CRAFTAD-WD-RECONCILE-REVERSED"
            });

            await Wallet.create({
                user: artisan._id,
                balance: 7000,
                currency: "NGN"
            });

            jest.spyOn(global, "fetch").mockResolvedValue(
                verifyPaystackTransfer(withdrawal.reference, {
                    status: "reversed"
                })
            );

            const { token } = await createAdmin("super_admin");

            const response = await reconcile(token, withdrawal.reference);

            const updated = await Transaction.findById(withdrawal._id);
            const wallet = await Wallet.findOne({ user: artisan._id });

            expect(response.status).toBe(200);
            expect(response.body.refunded).toBe(true);

            expect(updated.status).toBe("failed");
            expect(updated.paystack.transferStatus).toBe("reversed");
            expect(wallet.balance).toBe(12000);

            expect(
                await Transaction.countDocuments({
                    type: "withdrawal_refund",
                    relatedTransaction: withdrawal._id
                })
            ).toBe(1);
        });

        it("leaves a withdrawal under review when Paystack still reports pending", async () => {
            const withdrawal = await createTransaction(artisan, {
                reference: "CRAFTAD-WD-RECONCILE-PENDING"
            });

            await Wallet.create({
                user: artisan._id,
                balance: 7000,
                currency: "NGN"
            });

            jest.spyOn(global, "fetch").mockResolvedValue(
                verifyPaystackTransfer(withdrawal.reference, {
                    status: "pending"
                })
            );

            const { token } = await createAdmin("super_admin");

            const response = await reconcile(token, withdrawal.reference);

            const updated = await Transaction.findById(withdrawal._id);
            const wallet = await Wallet.findOne({ user: artisan._id });

            expect(response.status).toBe(200);
            expect(response.body.reconciled).toBe(false);
            expect(response.body.status).toBe("requires_review");

            expect(updated.status).toBe("requires_review");
            expect(updated.paystack.transferStatus).toBe("pending");
            expect(updated.paystack.lastVerifiedAt).toBeInstanceOf(Date);

            expect(wallet.balance).toBe(7000);
        });

        it("does not move funds when Paystack returns a mismatched amount", async () => {
            const withdrawal = await createTransaction(artisan, {
                status: "requires_review",
                reference: "CRAFTAD-WD-RECONCILE-MISMATCH"
            });

            await Wallet.create({
                user: artisan._id,
                balance: 7000,
                currency: "NGN"
            });

            jest.spyOn(global, "fetch").mockResolvedValue(
                verifyPaystackTransfer(withdrawal.reference, {
                    amount: 250000,
                    status: "failed"
                })
            );

            const { token } = await createAdmin("super_admin");

            const response = await reconcile(token, withdrawal.reference);

            const updated = await Transaction.findById(withdrawal._id);
            const wallet = await Wallet.findOne({ user: artisan._id });

            expect(response.status).toBe(409);
            expect(updated.status).toBe("requires_review");
            expect(wallet.balance).toBe(7000);

            expect(
                await Transaction.countDocuments({
                    type: "withdrawal_refund",
                    relatedTransaction: withdrawal._id
                })
            ).toBe(0);
        });

        it("moves an unconfirmed Paystack 404 withdrawal into requires_review without refunding", async () => {
            const withdrawal = await createTransaction(artisan, {
                status: "pending",
                reference: "CRAFTAD-WD-RECONCILE-NOT-FOUND",
                paystack: {
                    recipientCode: "RCP_TEST",
                    transferCode: null,
                    transferId: null,
                    transferStatus: "pending"
                }
            });

            jest.spyOn(global, "fetch").mockResolvedValue({
                ok: false,
                status: 404,
                json: async () => ({
                    status: false,
                    message: "Transfer not found",
                    data: null
                })
            });

            const { token } = await createAdmin("super_admin");

            const response = await reconcile(token, withdrawal.reference);

            const updated = await Transaction.findById(withdrawal._id);

            expect(response.status).toBe(502);
            expect(updated.status).toBe("requires_review");
            expect(updated.paystack.transferStatus).toBe("pending");
            expect(updated.paystack.lastVerifiedAt).toBeInstanceOf(Date);

            expect(
                await Transaction.countDocuments({
                    type: "withdrawal_refund",
                    relatedTransaction: withdrawal._id
                })
            ).toBe(0);
        });


        it("moves a pending withdrawal into review when Paystack cannot be reached", async () => {
            const withdrawal = await createTransaction(artisan, {
                status: "pending",
                reference: "CRAFTAD-WD-RECONCILE-TIMEOUT"
            });

            jest.spyOn(global, "fetch").mockRejectedValue(
                new Error("Network timeout")
            );

            const { token } = await createAdmin("super_admin");

            const response = await reconcile(token, withdrawal.reference);

            const updated = await Transaction.findById(withdrawal._id);

            expect(response.status).toBe(502);
            expect(response.body.status).toBe("requires_review");

            expect(updated.status).toBe("requires_review");
            expect(updated.paystack.transferStatus).toBe("pending");
            expect(updated.paystack.lastVerifiedAt).toBeInstanceOf(Date);

            expect(
                await Transaction.countDocuments({
                    type: "withdrawal_refund",
                    relatedTransaction: withdrawal._id
                })
            ).toBe(0);
        });
    });
});
