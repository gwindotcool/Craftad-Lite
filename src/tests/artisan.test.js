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

        it.each([
            [
                "reject non-array skills",
                { skills: "Plumbing" },
                "Skills must be provided as an array."
            ],
            [
                "reject more than 20 skills",
                { skills: Array.from({ length: 21 }, (_, i) => `Skill ${i}`) },
                "You cannot provide more than 20 skills."
            ],
            [
                "reject duplicate skills regardless of case",
                { skills: ["Plumbing", "plumbing"] },
                "Duplicate skills are not allowed."
            ],
            [
                "reject negative experience",
                { yearsOfExperience: -1 },
                "Years of experience must be a whole number between 0 and 60."
            ],
            [
                "reject decimal experience",
                { yearsOfExperience: 2.5 },
                "Years of experience must be a whole number between 0 and 60."
            ],
            [
                "reject experience above 60",
                { yearsOfExperience: 61 },
                "Years of experience must be a whole number between 0 and 60."
            ],
            [
                "reject string experience",
                { yearsOfExperience: "5" },
                "Years of experience must be a whole number between 0 and 60."
            ],
            [
                "reject non-string biography",
                { bio: 123 },
                "Biography must be a string of no more than 1000 characters."
            ],
            [
                "reject biography longer than 1000 characters",
                { bio: "a".repeat(1001) },
                "Biography must be a string of no more than 1000 characters."
            ]
        ])("should %s", async (description, invalidFields, expectedMessage) => {
            const response = await request(app)
                .post("/api/artisans/create")
                .set("Authorization", `Bearer ${token}`)
                .send({
                    ...validProfileData,
                    ...invalidFields
                });

            expect(response.status).toBe(400);
            expect(response.body.success).toBe(false);
            expect(response.body.message).toBe(expectedMessage);

            const savedProfile = await ArtisanProfile.findOne({
                user: artisan._id
            });

            expect(savedProfile).toBeNull();
        });

        it("should trim whitespace from valid skills and biography", async () => {
            const response = await request(app)
                .post("/api/artisans/create")
                .set("Authorization", `Bearer ${token}`)
                .send({
                    ...validProfileData,
                    skills: ["  Plumbing  ", " Pipe installation "],
                    bio: "  Experienced plumbing artisan  "
                });

            expect(response.status).toBe(201);
            expect(response.body.profile.skills).toEqual([
                "Plumbing",
                "Pipe installation"
            ]);
            expect(response.body.profile.bio).toBe(
                "Experienced plumbing artisan"
            );
        });

        it.each([
            [
                "reject non-array service areas",
                { serviceAreas: "Ibadan" },
                "Provide an array containing no more than 20 service areas."
            ],
            [
                "reject more than 20 service areas",
                {
                    serviceAreas: Array.from(
                        { length: 21 },
                        (_, i) => `Area ${i}`
                    )
                },
                "Provide an array containing no more than 20 service areas."
            ],
            [
                "reject duplicate service areas regardless of case",
                { serviceAreas: ["Ibadan", "ibadan"] },
                "Duplicate service areas are not allowed."
            ],
            [
                "reject empty service area names",
                { serviceAreas: [""] },
                "Each service area must contain between 1 and 100 characters."
            ],
            [
                "reject service area names longer than 100 characters",
                { serviceAreas: ["A".repeat(101)] },
                "Each service area must contain between 1 and 100 characters."
            ],
            [
                "reject service radius below 1",
                { serviceRadiusKm: 0 },
                "Service radius must be a number between 1 and 200 kilometres."
            ],
            [
                "reject service radius above 200",
                { serviceRadiusKm: 201 },
                "Service radius must be a number between 1 and 200 kilometres."
            ],
            [
                "reject string service radius",
                { serviceRadiusKm: "15" },
                "Service radius must be a number between 1 and 200 kilometres."
            ],
            [
                "reject invalid GeoJSON type",
                {
                    location: {
                        type: "Polygon",
                        coordinates: [3.947, 7.377]
                    }
                },
                "Location must be a GeoJSON Point with [longitude, latitude]."
            ],
            [
                "reject invalid coordinate count",
                {
                    location: {
                        type: "Point",
                        coordinates: [3.947]
                    }
                },
                "Location must be a GeoJSON Point with [longitude, latitude]."
            ],
            [
                "reject longitude outside valid range",
                {
                    location: {
                        type: "Point",
                        coordinates: [181, 7.377]
                    }
                },
                "Location coordinates must contain a valid longitude and latitude."
            ],
            [
                "reject latitude outside valid range",
                {
                    location: {
                        type: "Point",
                        coordinates: [3.947, 91]
                    }
                },
                "Location coordinates must contain a valid longitude and latitude."
            ],
            [
                "reject non-numeric coordinates",
                {
                    location: {
                        type: "Point",
                        coordinates: ["3.947", 7.377]
                    }
                },
                "Location coordinates must contain a valid longitude and latitude."
            ]
        ])("should %s", async (description, invalidFields, expectedMessage) => {
            const response = await request(app)
                .post("/api/artisans/create")
                .set("Authorization", `Bearer ${token}`)
                .send({
                    ...validProfileData,
                    ...invalidFields
                });

            expect(response.status).toBe(400);
            expect(response.body.success).toBe(false);
            expect(response.body.message).toBe(expectedMessage);

            const savedProfile = await ArtisanProfile.findOne({
                user: artisan._id
            });

            expect(savedProfile).toBeNull();
        });

        it.each([
            ["tier", "elite"],
            ["ratingAverage", 5],
            ["totalJobsCompleted", 100],
            ["totalReviews", 100],
            ["portfolioMediaCount", 10],
            ["isPublic", true]
        ])("should reject attempts to set protected field %s", async (field, value) => {
            const response = await request(app)
                .post("/api/artisans/create")
                .set("Authorization", `Bearer ${token}`)
                .send({
                    ...validProfileData,
                    [field]: value
                });

            expect(response.status).toBe(400);
            expect(response.body.success).toBe(false);
            expect(response.body.message).toContain(
                `Unsupported profile field(s): ${field}`
            );

            const savedProfile = await ArtisanProfile.findOne({
                user: artisan._id
            });

            expect(savedProfile).toBeNull();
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

        it.each([
            ["tier", "elite"],
            ["ratingAverage", 5],
            ["totalJobsCompleted", 100],
            ["totalReviews", 100],
            ["portfolioMediaCount", 10],
            ["isPublic", true]
        ])("should reject attempts to modify protected field %s", async (field, value) => {
            const response = await request(app)
                .patch("/api/artisans/update")
                .set("Authorization", `Bearer ${token}`)
                .send({
                    [field]: value
                });

            expect(response.status).toBe(400);
            expect(response.body.success).toBe(false);
            expect(response.body.message).toContain(
                `Unsupported profile field(s): ${field}`
            );

            const savedProfile = await ArtisanProfile.findOne({
                user: artisan._id
            });

            expect(savedProfile.tier).toBe("starter");
            expect(savedProfile.ratingAverage).toBe(0);
            expect(savedProfile.totalJobsCompleted).toBe(0);
            expect(savedProfile.totalReviews).toBe(0);
            expect(savedProfile.portfolioMediaCount).toBe(0);
            expect(savedProfile.isPublic).toBe(false);
        });

        it("should reject an empty update body", async () => {
            const response = await request(app)
                .patch("/api/artisans/update")
                .set("Authorization", `Bearer ${token}`)
                .send({});

            expect(response.status).toBe(400);
            expect(response.body.success).toBe(false);
            expect(response.body.message).toBe(
                "Provide at least one profile field to update."
            );
        });

        it("should preserve existing fields when performing a partial update", async () => {
            const response = await request(app)
                .patch("/api/artisans/update")
                .set("Authorization", `Bearer ${token}`)
                .send({
                    bio: "Updated plumbing biography"
                });

            expect(response.status).toBe(200);

            const savedProfile = await ArtisanProfile.findOne({
                user: artisan._id
            });

            expect(savedProfile.bio).toBe(
                "Updated plumbing biography"
            );
            expect(savedProfile.skills).toEqual(
                validProfileData.skills
            );
            expect(savedProfile.yearsOfExperience).toBe(3);
            expect(savedProfile.serviceAreas).toEqual(["Ibadan"]);
            expect(savedProfile.serviceRadiusKm).toBe(15);
            expect(savedProfile.location.coordinates).toEqual([
                3.947,
                7.377
            ]);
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
