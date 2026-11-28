
require("./setup.js");

process.env.JWT_SECRET = "test_secret";
process.env.NODE_ENV = "test";

jest.mock("../config/cloudinary", () =>
    jest.fn(() => ({
        utils: {
            private_download_url: jest.fn(
                () => "https://private.example/temporary-document"
            )
        }
    }))
);

const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../../app");

const User = require("../models/User");
const Admin = require("../models/Admin");
const ArtisanVerification = require("../models/ArtisanVerification");

const createArtisan = async () => {
    return User.create({
        fullName: "Test Artisan",
        email: "artisan@example.com",
        password: "Password123!",
        role: "artisan"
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

const createVerification = async (artisan, status = "pending") => {
    return ArtisanVerification.create({
        artisan: artisan._id,
        status,
        documentType: "nin",
        document: {
            publicId: "craftad/verification/private-test-document",
            resourceType: "image",
            format: "jpg",
            mimeType: "image/jpeg",
            size: 1024
        },
        submittedAt: new Date()
    });
};

describe("Admin Verification Routes", () => {
    let artisan;

    beforeEach(async () => {
        artisan = await createArtisan();
    });

    describe("GET /api/admin/verification", () => {
        it("rejects requests without an admin token", async () => {
            const response = await request(app)
                .get("/api/admin/verification");

            expect(response.status).toBe(401);
        });

        it("rejects an ordinary artisan account", async () => {
            const token = jwt.sign(
                { id: artisan._id, role: "artisan" },
                process.env.JWT_SECRET
            );

            const response = await request(app)
                .get("/api/admin/verification")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(401);
        });

        it("allows a moderator to view pending submissions without exposing documents", async () => {
            await createVerification(artisan);

            const { token } = await createAdmin("moderator");

            const response = await request(app)
                .get("/api/admin/verification")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.count).toBe(1);

            const submission = response.body.verifications[0];

            expect(submission.artisan.fullName).toBe("Test Artisan");
            expect(submission.status).toBe("pending");
            expect(submission.document).toBeUndefined();
            expect(JSON.stringify(submission)).not.toContain(
                "private-test-document"
            );
        });

        it("allows a super admin to view the verification queue", async () => {
            await createVerification(artisan);

            const { token } = await createAdmin("super_admin");

            const response = await request(app)
                .get("/api/admin/verification")
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.count).toBe(1);
        });
    });

    describe("GET /api/admin/verification/:artisanId/document", () => {
        it("allows an authenticated moderator to retrieve a private document URL", async () => {
            const verification = await createVerification(artisan);
            const { token } = await createAdmin("moderator");

            const response = await request(app)
                .get(`/api/admin/verification/${artisan._id}/document`)
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.document.url).toBe(
                "https://private.example/temporary-document"
            );
            expect(response.body.document.expiresInSeconds).toBe(300);

            const updatedVerification =
                await ArtisanVerification.findById(verification._id);

            expect(updatedVerification.status).toBe("under_review");
        });

        it("allows a super admin to retrieve a document already under review", async () => {
            await createVerification(artisan, "under_review");

            const { token } = await createAdmin("super_admin");

            const response = await request(app)
                .get(`/api/admin/verification/${artisan._id}/document`)
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.document.url).toBe(
                "https://private.example/temporary-document"
            );
        });

        it("does not allow access to a rejected submission document", async () => {
            await createVerification(artisan, "rejected");

            const { token } = await createAdmin("moderator");

            const response = await request(app)
                .get(`/api/admin/verification/${artisan._id}/document`)
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(409);
        });
    });
});
