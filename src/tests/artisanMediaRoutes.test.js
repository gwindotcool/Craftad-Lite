require("./setup");

process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";

const request = require("supertest");
const jwt = require("jsonwebtoken");

const app = require("../../app");

const User = require("../models/User");
const ArtisanMedia = require("../models/ArtisanMedia");

describe("GET /api/artisans/me/portfolio", () => {
    let artisan;
    let anotherArtisan;
    let customer;
    let artisanToken;
    let customerToken;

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
        role = "customer"
    }) => User.create({
        fullName,
        email,
        password: "Password123!",
        role
    });

    const createMedia = async (owner, overrides = {}) =>
        ArtisanMedia.create({
            artisan: owner._id,
            publicId: `craftad/portfolio/${owner._id}/${Date.now()}-${Math.random()}`,
            url: "https://res.cloudinary.com/test/image/upload/portfolio.jpg",
            resourceType: "image",
            format: "jpg",
            mimeType: "image/jpeg",
            size: 1024,
            ...overrides
        });

    beforeEach(async () => {
        artisan = await createUser({
            fullName: "Portfolio Artisan",
            email: "portfolio-artisan@test.com",
            role: "artisan"
        });

        anotherArtisan = await createUser({
            fullName: "Another Artisan",
            email: "another-artisan@test.com",
            role: "artisan"
        });

        customer = await createUser({
            fullName: "Portfolio Customer",
            email: "portfolio-customer@test.com"
        });

        artisanToken = createToken(artisan);
        customerToken = createToken(customer);
    });

    it("rejects requests without authentication", async () => {
        const response = await request(app)
            .get("/api/artisans/me/portfolio");

        expect(response.status).toBe(401);
    });

    it("rejects customers attempting to retrieve an artisan portfolio", async () => {
        const response = await request(app)
            .get("/api/artisans/me/portfolio")
            .set("Authorization", `Bearer ${customerToken}`);

        expect(response.status).toBe(403);
    });

    it("returns an empty portfolio when the artisan has no images", async () => {
        const response = await request(app)
            .get("/api/artisans/me/portfolio")
            .set("Authorization", `Bearer ${artisanToken}`);

        expect(response.status).toBe(200);
        expect(response.body.success).toBe(true);
        expect(response.body.media).toEqual([]);
        expect(response.body.count).toBe(0);
    });

    it("returns only the authenticated artisan's portfolio images", async () => {
        await createMedia(artisan, {
            caption: "First project",
            position: 0
        });

        await createMedia(artisan, {
            caption: "Second project",
            position: 1
        });

        await createMedia(anotherArtisan, {
            caption: "Another artisan's private portfolio",
            position: 0
        });

        const response = await request(app)
            .get("/api/artisans/me/portfolio")
            .set("Authorization", `Bearer ${artisanToken}`);

        expect(response.status).toBe(200);
        expect(response.body.success).toBe(true);
        expect(response.body.count).toBe(2);
        expect(response.body.media).toHaveLength(2);

        expect(
            response.body.media.map((item) => item.caption)
        ).toEqual([
            "First project",
            "Second project"
        ]);

        expect(
            response.body.media.some(
                (item) => item.caption === "Another artisan's private portfolio"
            )
        ).toBe(false);
    });

    it("does not expose private Cloudinary storage metadata", async () => {
        await createMedia(artisan, {
            caption: "Completed installation"
        });

        const response = await request(app)
            .get("/api/artisans/me/portfolio")
            .set("Authorization", `Bearer ${artisanToken}`);

        expect(response.status).toBe(200);

        const media = response.body.media[0];

        expect(media).toHaveProperty("_id");
        expect(media).toHaveProperty("url");
        expect(media).toHaveProperty("caption");
        expect(media).toHaveProperty("position");
        expect(media).toHaveProperty("uploadedAt");

        expect(media).not.toHaveProperty("publicId");
        expect(media).not.toHaveProperty("mimeType");
        expect(media).not.toHaveProperty("size");
        expect(media).not.toHaveProperty("resourceType");
        expect(media).not.toHaveProperty("format");
    });
    describe("Artisan cover photo routes", () => {
        it("rejects unauthenticated cover photo uploads", async () => {
            const response = await request(app)
                .post("/api/artisans/me/cover-photo");

            expect(response.status).toBe(401);
        });

        it("rejects customers attempting to upload a cover photo", async () => {
            const response = await request(app)
                .post("/api/artisans/me/cover-photo")
                .set("Authorization", `Bearer ${customerToken}`);

            expect(response.status).toBe(403);
        });

        it("rejects unauthenticated cover photo deletion", async () => {
            const response = await request(app)
                .delete("/api/artisans/me/cover-photo");

            expect(response.status).toBe(401);
        });

        it("rejects customers attempting to delete a cover photo", async () => {
            const response = await request(app)
                .delete("/api/artisans/me/cover-photo")
                .set("Authorization", `Bearer ${customerToken}`);

            expect(response.status).toBe(403);
        });

        it("allows an authenticated artisan to reach the cover photo upload controller", async () => {
            const response = await request(app)
                .post("/api/artisans/me/cover-photo")
                .set("Authorization", `Bearer ${artisanToken}`);

            expect(response.status).toBe(400);
            expect(response.body.message).toBe(
                "Please select a cover photo."
            );
        });
    });
});
