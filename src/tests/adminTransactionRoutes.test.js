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

const createAdmin = async (role = "moderator") => {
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
        type: "wallet_fund",
        amount: 5000,
        reference: `CRAFTAD-TX-${Math.random().toString(16).slice(2)}`,
        status: "successful",
        description: "Wallet funding",
        ...overrides
    });
};

describe("Admin Transaction Routes", () => {
    let artisan;
    let customer;

    beforeEach(async () => {
        artisan = await createUser("artisan", "artisan@example.com");
        customer = await createUser("customer", "customer@example.com");
    });

    describe("GET /api/admin/transactions", () => {

        it("should include ownerless platform fee transactions in admin history", async () => {
            await Transaction.create({
                type: "platform_fee",
                amount: 500,
                reference: "CRAFTAD-OWNERLESS-FEE",
                status: "successful",
                description: "Platform fee collected"
            });

            const { token } = await createAdmin();

            const response = await request(app)
                .get("/api/admin/transactions?type=platform_fee")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.count).toBe(1);

            expect(response.body.transactions[0]).toMatchObject({
                type: "platform_fee",
                amount: 500,
                reference: "CRAFTAD-OWNERLESS-FEE",
                status: "successful"
            });

            expect(response.body.transactions[0]).not.toHaveProperty("user");
        });

        it("rejects unauthenticated requests and ordinary user tokens", async () => {
            const unauthenticatedResponse = await request(app)
                .get("/api/admin/transactions");

            expect(unauthenticatedResponse.status).toBe(401);

            const userToken = jwt.sign(
                { id: artisan._id, role: "artisan" },
                process.env.JWT_SECRET
            );

            const userResponse = await request(app)
                .get("/api/admin/transactions")
                .set("Authorization", `Bearer ${userToken}`);

            expect(userResponse.status).toBe(401);
        });

        it("returns transactions with populated user details", async () => {
            await createTransaction(artisan, {
                reference: "CRAFTAD-TX-POPULATED"
            });

            const { token } = await createAdmin();

            const response = await request(app)
                .get("/api/admin/transactions")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.count).toBe(1);
            expect(response.body.transactions).toHaveLength(1);

            const transaction = response.body.transactions[0];

            expect(transaction.reference).toBe("CRAFTAD-TX-POPULATED");
            expect(transaction.type).toBe("wallet_fund");
            expect(transaction.amount).toBe(5000);
            expect(transaction.status).toBe("successful");

            expect(transaction.user).toMatchObject({
                fullName: "Test Artisan",
                email: "artisan@example.com",
                role: "artisan"
            });

            expect(transaction.idempotencyKey).toBeUndefined();
            expect(transaction.requestHash).toBeUndefined();
            expect(transaction.paystack?.recipientCode).toBeUndefined();
        });

        it("filters transactions by type and status", async () => {
            await createTransaction(artisan, {
                reference: "CRAFTAD-TX-WITHDRAWAL",
                type: "withdrawal",
                status: "pending"
            });

            await createTransaction(customer, {
                reference: "CRAFTAD-TX-FUND",
                type: "wallet_fund",
                status: "successful"
            });

            const { token } = await createAdmin();

            const response = await request(app)
                .get("/api/admin/transactions?type=withdrawal&status=pending")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.count).toBe(1);
            expect(response.body.transactions).toHaveLength(1);

            expect(response.body.transactions[0]).toMatchObject({
                reference: "CRAFTAD-TX-WITHDRAWAL",
                type: "withdrawal",
                status: "pending"
            });
        });

        it("supports pagination and returns pagination metadata", async () => {
            await createTransaction(artisan, {
                reference: "CRAFTAD-TX-PAGE-1"
            });

            await createTransaction(customer, {
                reference: "CRAFTAD-TX-PAGE-2"
            });

            const { token } = await createAdmin();

            const response = await request(app)
                .get("/api/admin/transactions?page=1&limit=1")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.count).toBe(2);
            expect(response.body.transactions).toHaveLength(1);

            expect(response.body.pagination).toMatchObject({
                page: 1,
                limit: 1,
                total: 2,
                totalPages: 2
            });
        });

        it("searches transactions by reference and user email", async () => {
            await createTransaction(artisan, {
                reference: "CRAFTAD-SEARCH-REFERENCE"
            });

            await createTransaction(customer, {
                reference: "CRAFTAD-SEARCH-CUSTOMER"
            });

            const { token } = await createAdmin();

            const referenceResponse = await request(app)
                .get("/api/admin/transactions?search=CRAFTAD-SEARCH-REFERENCE")
                .set("Authorization", `Bearer ${token}`);

            expect(referenceResponse.status).toBe(200);
            expect(referenceResponse.body.count).toBe(1);
            expect(referenceResponse.body.transactions[0].reference).toBe(
                "CRAFTAD-SEARCH-REFERENCE"
            );

            const emailResponse = await request(app)
                .get("/api/admin/transactions?search=customer@example.com")
                .set("Authorization", `Bearer ${token}`);

            expect(emailResponse.status).toBe(200);
            expect(emailResponse.body.count).toBe(1);
            expect(emailResponse.body.transactions[0].user.email).toBe(
                "customer@example.com"
            );
        });
    });
});
