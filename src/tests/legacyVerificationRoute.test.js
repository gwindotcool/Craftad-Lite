
require("./setup.js");

process.env.JWT_SECRET = "test_secret";

const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../../app");

const User = require("../models/User");
const Admin = require("../models/Admin");

describe("Legacy Artisan Verification Route", () => {
    let artisan;
    let adminToken;

    beforeEach(async () => {
        artisan = await User.create({
            fullName: "Test Artisan",
            email: `artisan-${Date.now()}@example.com`,
            password: "Password123!",
            role: "artisan",
            isVerified: false
        });

        const admin = await Admin.create({
            name: "Test Moderator",
            email: `admin-${Date.now()}@example.com`,
            password: "Password123!",
            role: "moderator",
            isActive: true
        });

        adminToken = jwt.sign(
            { id: admin._id },
            process.env.JWT_SECRET,
            { expiresIn: "1h" }
        );
    });

    it("returns 404 and cannot verify an artisan through the retired endpoint", async () => {
        const response = await request(app)
            .patch(`/api/admin/users/${artisan._id}/verify`)
            .set("Authorization", `Bearer ${adminToken}`)
            .send({ isVerified: true });

        expect(response.status).toBe(404);

        const unchangedArtisan = await User.findById(artisan._id);

        expect(unchangedArtisan.isVerified).toBe(false);
    });
});
