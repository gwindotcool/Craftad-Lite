process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";

require("./setup.js");

const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../../app");

const User = require("../models/User");
const Transaction = require("../models/Transaction");

const generateToken = (user) =>
    jwt.sign(
        { userId: user._id, role: user.role },
        process.env.JWT_SECRET,
        { expiresIn: "1h" }
    );

describe("Transaction API integration tests", () => {
    let user;
    let otherUser;
    let token;

    beforeEach(async () => {
        user = await User.create({
            fullName: "Test Customer",
            email: "transaction-test@example.com",
            password: "password123",
            role: "customer"
        });

        otherUser = await User.create({
            fullName: "Another Customer",
            email: "other-transaction-test@example.com",
            password: "password123",
            role: "customer"
        });

        token = generateToken(user);
    });

    describe("GET /api/transactions/my", () => {
        it("should exclude platform fees, including historical customer-owned records", async () => {
            await Transaction.create([
                {
                    user: user._id,
                    type: "wallet_fund",
                    amount: 10000,
                    reference: "TXN-PERSONAL-FUND",
                    status: "successful"
                },
                {
                    // Simulates a historical record created by the old implementation.
                    user: user._id,
                    type: "platform_fee",
                    amount: 500,
                    reference: "TXN-LEGACY-PLATFORM-FEE",
                    status: "successful"
                },
                {
                    // Simulates a correctly recorded platform fee.
                    type: "platform_fee",
                    amount: 500,
                    reference: "TXN-OWNERLESS-PLATFORM-FEE",
                    status: "successful"
                }
            ]);

            const response = await request(app)
                .get("/api/transactions/my")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.count).toBe(1);
            expect(response.body.transactions).toHaveLength(1);

            expect(response.body.transactions[0].reference)
                .toBe("TXN-PERSONAL-FUND");

            expect(
                response.body.transactions.some(
                    (transaction) => transaction.type === "platform_fee"
                )
            ).toBe(false);
        });

        it("should return only the authenticated user's transactions", async () => {
            await Transaction.create([
                {
                    user: user._id,
                    type: "wallet_fund",
                    amount: 10000,
                    reference: "TXN-USER-001",
                    status: "successful",
                    description: "Customer wallet funding"
                },
                {
                    user: otherUser._id,
                    type: "wallet_fund",
                    amount: 20000,
                    reference: "TXN-OTHER-001",
                    status: "successful",
                    description: "Another customer's wallet funding"
                }
            ]);

            const response = await request(app)
                .get("/api/transactions/my")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.count).toBe(1);
            expect(response.body.transactions).toHaveLength(1);
            expect(response.body.transactions[0].reference)
                .toBe("TXN-USER-001");
        });

        it("should return transactions ordered from newest to oldest", async () => {
            await Transaction.create([
                {
                    user: user._id,
                    type: "wallet_fund",
                    amount: 5000,
                    reference: "TXN-OLDER",
                    status: "successful",
                    createdAt: new Date("2026-01-01T10:00:00.000Z")
                },
                {
                    user: user._id,
                    type: "wallet_fund",
                    amount: 10000,
                    reference: "TXN-NEWER",
                    status: "successful",
                    createdAt: new Date("2026-02-01T10:00:00.000Z")
                }
            ]);

            const response = await request(app)
                .get("/api/transactions/my")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.count).toBe(2);
            expect(response.body.transactions[0].reference)
                .toBe("TXN-NEWER");
            expect(response.body.transactions[1].reference)
                .toBe("TXN-OLDER");
        });

        it("should reject requests without an authentication token", async () => {
            const response = await request(app)
                .get("/api/transactions/my");

            expect(response.status).toBe(401);
            expect(response.body.success).toBe(false);
        });
    });
});
