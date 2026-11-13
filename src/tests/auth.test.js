process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";

require("./setup.js");

const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../../app");
const User = require("../models/User");

const generateToken = (user) =>
    jwt.sign(
        { userId: user._id, role: user.role },
        process.env.JWT_SECRET,
        { expiresIn: "1h" }
    );

describe("Authentication API integration tests", () => {
    let user;
    let token;

    beforeEach(async () => {
        user = await User.create({
            fullName: "Test Customer",
            email: "auth-test@example.com",
            password: "password123",
            role: "customer"
        });

        token = generateToken(user);
    });

    describe("GET /api/auth/profile", () => {
        it("should return the authenticated user's profile", async () => {
            const response = await request(app)
                .get("/api/auth/profile")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.user.email).toBe(user.email);
            expect(response.body.user.fullName).toBe(user.fullName);
            expect(response.body.user.password).toBeUndefined();
        });

        it("should reject a request without a token", async () => {
            const response = await request(app)
                .get("/api/auth/profile");

            expect(response.status).toBe(401);
        });
    });

    describe("POST /api/auth/fcm-token", () => {
        it("should register an FCM token for the authenticated user", async () => {
            const response = await request(app)
                .post("/api/auth/fcm-token")
                .set("Authorization", `Bearer ${token}`)
                .send({ token: "test-fcm-token" });

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);

            const updatedUser = await User.findById(user._id);
            expect(updatedUser.fcmTokens).toContain("test-fcm-token");
        });

        it("should reject registration when the token is missing", async () => {
            const response = await request(app)
                .post("/api/auth/fcm-token")
                .set("Authorization", `Bearer ${token}`)
                .send({});

            expect(response.status).toBe(400);
        });

        it("should not store duplicate FCM tokens", async () => {
            await request(app)
                .post("/api/auth/fcm-token")
                .set("Authorization", `Bearer ${token}`)
                .send({ token: "duplicate-fcm-token" });

            await request(app)
                .post("/api/auth/fcm-token")
                .set("Authorization", `Bearer ${token}`)
                .send({ token: "duplicate-fcm-token" });

            const updatedUser = await User.findById(user._id);

            expect(
                updatedUser.fcmTokens.filter(
                    (item) => item === "duplicate-fcm-token"
                )
            ).toHaveLength(1);
        });
    });

    describe("DELETE /api/auth/fcm-token", () => {
        it("should remove an FCM token from the authenticated user", async () => {
            user.fcmTokens = ["token-to-remove", "token-to-keep"];
            await user.save();

            const response = await request(app)
                .delete("/api/auth/fcm-token")
                .set("Authorization", `Bearer ${token}`)
                .send({ token: "token-to-remove" });

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);

            const updatedUser = await User.findById(user._id);
            expect(updatedUser.fcmTokens).not.toContain("token-to-remove");
            expect(updatedUser.fcmTokens).toContain("token-to-keep");
        });
        it("should reject removal when the token is missing", async () => {
            const response = await request(app)
                .delete("/api/auth/fcm-token")
                .set("Authorization", `Bearer ${token}`)
                .send({});

            expect(response.status).toBe(400);
            expect(response.body.success).toBe(false);
            expect(response.body.message).toBe("FCM Token is required");
        });
    });
});
