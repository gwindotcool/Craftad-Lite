
require("./setup.js");

process.env.JWT_SECRET = "test_secret";
process.env.NODE_ENV = "test";

const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../../app");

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
});
