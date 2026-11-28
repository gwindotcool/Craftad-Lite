
require("./setup");

process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";

const request = require("supertest");
const jwt = require("jsonwebtoken");

const app = require("../../app");

const User = require("../models/User");
const ArtisanProfile = require("../models/ArtisanProfile");

describe("Public Artisan Routes", () => {
    let artisan;
    let customer;
    let profile;

    const createToken = (user) => jwt.sign(
        {
            id: user._id.toString(),
            role: user.role
        },
        process.env.JWT_SECRET
    );

    const createUser = async ({
                                  fullName,
                                  email,
                                  role = "customer",
                                  isActive = true
                              }) => User.create({
        fullName,
        email,
        password: "password123",
        role,
        isActive
    });

    const createArtisanProfile = async ({
                                            user,
                                            isPublic = false
                                        }) => ArtisanProfile.create({
        user: user._id,
        skills: ["Electrical repairs"],
        yearsOfExperience: 5,
        bio: "Experienced electrician",
        serviceAreas: ["Ibadan"],
        serviceRadiusKm: 15,
        location: {
            type: "Point",
            coordinates: [3.3792, 6.5244]
        },
        isPublic
    });

    beforeEach(async () => {
        artisan = await createUser({
            fullName: "Route Test Artisan",
            email: "route-artisan@test.com",
            role: "artisan"
        });

        customer = await createUser({
            fullName: "Route Test Customer",
            email: "route-customer@test.com"
        });

        profile = await createArtisanProfile({
            user: artisan
        });
    });

    describe("GET /api/artisans/public", () => {
        it("allows unauthenticated users to discover public artisans", async () => {
            profile.isPublic = true;
            await profile.save();

            const response = await request(app)
                .get("/api/artisans/public");

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.artisans).toHaveLength(1);
            expect(response.body.artisans[0].displayName)
                .toBe("Route Test Artisan");
        });

        it("does not return private artisans", async () => {
            const response = await request(app)
                .get("/api/artisans/public");

            expect(response.status).toBe(200);
            expect(response.body.artisans).toHaveLength(0);
        });

        it("does not expose private account fields", async () => {
            profile.isPublic = true;
            await profile.save();

            const response = await request(app)
                .get("/api/artisans/public");

            const publicArtisan = response.body.artisans[0];

            expect(publicArtisan).toBeDefined();
            expect(publicArtisan).not.toHaveProperty("email");
            expect(publicArtisan).not.toHaveProperty("password");
            expect(publicArtisan).not.toHaveProperty("location");
            expect(publicArtisan).not.toHaveProperty("fcmTokens");
        });
    });

    describe("GET /api/artisans/public/:artisanId", () => {
        it("allows unauthenticated users to view a public artisan profile", async () => {
            profile.isPublic = true;
            await profile.save();

            const response = await request(app)
                .get(`/api/artisans/public/${artisan._id}`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.artisan.displayName)
                .toBe("Route Test Artisan");
        });

        it("returns 404 for a private artisan profile", async () => {
            const response = await request(app)
                .get(`/api/artisans/public/${artisan._id}`);

            expect(response.status).toBe(404);
        });

        it("returns 404 for a nonexistent artisan", async () => {
            const mongoose = require("mongoose");
            const unknownId = new mongoose.Types.ObjectId();

            const response = await request(app)
                .get(`/api/artisans/public/${unknownId}`);

            expect(response.status).toBe(404);
        });
    });

    describe("PATCH /api/artisans/me/visibility", () => {
        it("rejects public visibility when the artisan has no bio", async () => {
            await ArtisanProfile.findOneAndUpdate(
                { user: artisan._id },
                { $unset: { bio: 1 } }
            );

            const response = await request(app)
                .patch("/api/artisans/me/visibility")
                .set("Authorization", `Bearer ${createToken(artisan)}`)
                .send({ isPublic: true });

            expect(response.status).toBe(400);
            expect(response.body.success).toBe(false);
            expect(response.body.missingRequirements).toContain(
                "a professional bio"
            );
        });

        it("rejects public visibility when the artisan has no service areas", async () => {
            await ArtisanProfile.findOneAndUpdate(
                { user: artisan._id },
                { $set: { serviceAreas: [] } }
            );

            const response = await request(app)
                .patch("/api/artisans/me/visibility")
                .set("Authorization", `Bearer ${createToken(artisan)}`)
                .send({ isPublic: true });

            expect(response.status).toBe(400);
            expect(response.body.success).toBe(false);
            expect(response.body.missingRequirements).toContain(
                "at least one service area"
            );
        });

        it("allows an artisan with an incomplete profile to make it private", async () => {
            await ArtisanProfile.findOneAndUpdate(
                { user: artisan._id },
                {
                    $unset: { bio: 1 },
                    $set: { isPublic: true }
                }
            );

            const response = await request(app)
                .patch("/api/artisans/me/visibility")
                .set("Authorization", `Bearer ${createToken(artisan)}`)
                .send({ isPublic: false });

            expect(response.status).toBe(200);
            expect(response.body.isPublic).toBe(false);

            const updatedProfile = await ArtisanProfile.findOne({
                user: artisan._id
            });

            expect(updatedProfile.isPublic).toBe(false);
        });
        it("rejects requests without authentication", async () => {
            const response = await request(app)
                .patch("/api/artisans/me/visibility")
                .send({ isPublic: true });

            expect(response.status).toBe(401);
        });

        it("rejects customers attempting to change artisan visibility", async () => {
            const response = await request(app)
                .patch("/api/artisans/me/visibility")
                .set("Authorization", `Bearer ${createToken(customer)}`)
                .send({ isPublic: true });

            expect(response.status).toBe(403);

            const unchangedProfile = await ArtisanProfile.findOne({
                user: artisan._id
            });

            expect(unchangedProfile.isPublic).toBe(false);
        });

        it("allows an artisan to enable public visibility", async () => {
            const response = await request(app)
                .patch("/api/artisans/me/visibility")
                .set("Authorization", `Bearer ${createToken(artisan)}`)
                .send({ isPublic: true });

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.isPublic).toBe(true);

            const updatedProfile = await ArtisanProfile.findOne({
                user: artisan._id
            });

            expect(updatedProfile.isPublic).toBe(true);
        });

        it("allows an artisan to disable public visibility", async () => {
            profile.isPublic = true;
            await profile.save();

            const response = await request(app)
                .patch("/api/artisans/me/visibility")
                .set("Authorization", `Bearer ${createToken(artisan)}`)
                .send({ isPublic: false });

            expect(response.status).toBe(200);
            expect(response.body.isPublic).toBe(false);

            const updatedProfile = await ArtisanProfile.findOne({
                user: artisan._id
            });

            expect(updatedProfile.isPublic).toBe(false);
        });

        it("rejects non-Boolean visibility values", async () => {
            const response = await request(app)
                .patch("/api/artisans/me/visibility")
                .set("Authorization", `Bearer ${createToken(artisan)}`)
                .send({ isPublic: "true" });

            expect(response.status).toBe(400);

            const unchangedProfile = await ArtisanProfile.findOne({
                user: artisan._id
            });

            expect(unchangedProfile.isPublic).toBe(false);
        });

        it("rejects extra fields in visibility requests", async () => {
            const response = await request(app)
                .patch("/api/artisans/me/visibility")
                .set("Authorization", `Bearer ${createToken(artisan)}`)
                .send({
                    isPublic: true,
                    tier: "elite",
                    totalJobsCompleted: 100
                });

            expect(response.status).toBe(400);

            const unchangedProfile = await ArtisanProfile.findOne({
                user: artisan._id
            });

            expect(unchangedProfile.isPublic).toBe(false);
            expect(unchangedProfile.tier).toBe("starter");
            expect(unchangedProfile.totalJobsCompleted).toBe(0);
        });

        it("returns 404 when an artisan has no profile", async () => {
            const artisanWithoutProfile = await createUser({
                fullName: "No Profile Artisan",
                email: "no-profile@test.com",
                role: "artisan"
            });

            const response = await request(app)
                .patch("/api/artisans/me/visibility")
                .set(
                    "Authorization",
                    `Bearer ${createToken(artisanWithoutProfile)}`
                )
                .send({ isPublic: true });

            expect(response.status).toBe(404);
        });
    });
});
