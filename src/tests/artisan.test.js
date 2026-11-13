process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";

require("./setup.js");

const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../../app");
const User = require("../models/User");
const ArtisanProfile = require("../models/ArtisanProfile");

const generateToken = (user) =>
    jwt.sign(
        { userId: user._id, role: user.role },
        process.env.JWT_SECRET,
        { expiresIn: "1h" }
    );

const validProfileData = {
    skills: ["Plumbing", "Pipe installation"],
    yearsOfExperience: 3,
    bio: "Experienced plumbing artisan",
    serviceAreas: ["Ibadan"],
    serviceRadiusKm: 15,
    location: {
        type: "Point",
        coordinates: [3.947, 7.377]
    }
};

describe("Artisan Profile API integration tests", () => {
    let artisan;
    let token;

    beforeEach(async () => {
        artisan = await User.create({
            fullName: "Test Artisan",
            email: "artisan-test@example.com",
            password: "password123",
            role: "artisan"
        });

        token = generateToken(artisan);
    });

    describe("POST /api/artisans/create", () => {
        it("should create a profile for the authenticated artisan", async () => {
            const response = await request(app)
                .post("/api/artisans/create")
                .set("Authorization", `Bearer ${token}`)
                .send(validProfileData);

            expect(response.status).toBe(201);
            expect(response.body.success).toBe(true);
            expect(response.body.message).toBe("Profile created");
            expect(response.body.profile.user).toBe(artisan._id.toString());

            const savedProfile = await ArtisanProfile.findOne({
                user: artisan._id
            });

            expect(savedProfile).not.toBeNull();
            expect(savedProfile.skills).toEqual(validProfileData.skills);
        });

        it("should reject a duplicate artisan profile", async () => {
            await ArtisanProfile.create({
                ...validProfileData,
                user: artisan._id
            });

            const response = await request(app)
                .post("/api/artisans/create")
                .set("Authorization", `Bearer ${token}`)
                .send(validProfileData);

            expect(response.status).toBe(400);
            expect(response.body.success).toBe(false);
            expect(response.body.message).toBe(
                "Artisan profile already exists"
            );
        });

        it("should reject requests without authentication", async () => {
            const response = await request(app)
                .post("/api/artisans/create")
                .send(validProfileData);

            expect(response.status).toBe(401);
        });
    });

    describe("GET /api/artisans/me", () => {
        it("should return the authenticated artisan's profile", async () => {
            await ArtisanProfile.create({
                ...validProfileData,
                user: artisan._id
            });

            const response = await request(app)
                .get("/api/artisans/me")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.artisan.user).toBe(artisan._id.toString());
            expect(response.body.artisan.skills).toEqual(
                validProfileData.skills
            );
        });

        it("should return 404 when the artisan has no profile", async () => {
            const response = await request(app)
                .get("/api/artisans/me")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(404);
            expect(response.body.message).toBe(
                "Artisan profile not found"
            );
        });
    });

    describe("PATCH /api/artisans/update", () => {
        beforeEach(async () => {
            await ArtisanProfile.create({
                ...validProfileData,
                user: artisan._id
            });
        });

        it("should update the authenticated artisan's profile", async () => {
            const response = await request(app)
                .patch("/api/artisans/update")
                .set("Authorization", `Bearer ${token}`)
                .send({
                    bio: "Updated artisan biography",
                    yearsOfExperience: 5,
                    serviceRadiusKm: 20
                });

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.profile.bio).toBe(
                "Updated artisan biography"
            );
            expect(response.body.profile.yearsOfExperience).toBe(5);
            expect(response.body.profile.serviceRadiusKm).toBe(20);

            const savedProfile = await ArtisanProfile.findOne({
                user: artisan._id
            });

            expect(savedProfile.bio).toBe("Updated artisan biography");
        });

        it("should reject an empty skills array", async () => {
            const response = await request(app)
                .patch("/api/artisans/update")
                .set("Authorization", `Bearer ${token}`)
                .send({ skills: [] });

            expect(response.status).toBe(400);
            expect(response.body.success).toBe(false);
            expect(response.body.message).toBe(
                "At least one skill is required"
            );
        });
    });

    describe("Artisan role protection", () => {
        it("should reject customers trying to access artisan endpoints", async () => {
            const customer = await User.create({
                fullName: "Test Customer",
                email: "artisan-customer-test@example.com",
                password: "password123",
                role: "customer"
            });

            const customerToken = generateToken(customer);

            const response = await request(app)
                .get("/api/artisans/me")
                .set("Authorization", `Bearer ${customerToken}`);

            expect(response.status).toBe(403);
        });
    });
});
