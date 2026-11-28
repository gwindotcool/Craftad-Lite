require("./setup");

process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";

const { Writable } = require("stream");

jest.mock("../config/cloudinary", () => jest.fn());

const getCloudinary = require("../config/cloudinary");
const request = require("supertest");
const jwt = require("jsonwebtoken");

const app = require("../../app");
const User = require("../models/User");
const ArtisanVerification = require("../models/ArtisanVerification");

const createToken = (user) =>
    jwt.sign(
        {
            id: user._id.toString(),
            role: user.role
        },
        process.env.JWT_SECRET
    );

describe("POST /api/artisans/me/verification", () => {
    let artisan;
    let customer;
    let artisanToken;
    let customerToken;
    let mockUploadStream;
    let mockDestroy;

    const validJpeg = Buffer.from([
        0xff, 0xd8, 0xff, 0xe0,
        0x00, 0x10, 0x41, 0x42
    ]);

    beforeEach(async () => {
        artisan = await User.create({
            fullName: "Test Artisan",
            email: "verification-artisan@example.com",
            password: "Password123!",
            role: "artisan"
        });

        customer = await User.create({
            fullName: "Test Customer",
            email: "verification-customer@example.com",
            password: "Password123!",
            role: "customer"
        });

        artisanToken = createToken(artisan);
        customerToken = createToken(customer);

        mockUploadStream = jest.fn((options, callback) => {
            const result = {
                public_id: "craftad/verification/test-document",
                format: "jpg",
                resource_type: "image"
            };

            return new Writable({
                write(chunk, encoding, done) {
                    done();
                },
                final(done) {
                    callback(null, result);
                    done();
                }
            });
        });

        mockDestroy = jest.fn().mockResolvedValue({
            result: "ok"
        });

        getCloudinary.mockReturnValue({
            uploader: {
                upload_stream: mockUploadStream,
                destroy: mockDestroy
            }
        });
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    it("rejects requests without authentication", async () => {
        const response = await request(app)
            .post("/api/artisans/me/verification")
            .field("documentType", "nin")
            .attach("document", validJpeg, {
                filename: "identity.jpg",
                contentType: "image/jpeg"
            });

        expect(response.status).toBe(401);
        expect(mockUploadStream).not.toHaveBeenCalled();
    });

    it("rejects authenticated customers", async () => {
        const response = await request(app)
            .post("/api/artisans/me/verification")
            .set("Authorization", `Bearer ${customerToken}`)
            .field("documentType", "nin")
            .attach("document", validJpeg, {
                filename: "identity.jpg",
                contentType: "image/jpeg"
            });

        expect(response.status).toBe(403);
        expect(mockUploadStream).not.toHaveBeenCalled();
    });

    it("rejects an artisan request without a document", async () => {
        const response = await request(app)
            .post("/api/artisans/me/verification")
            .set("Authorization", `Bearer ${artisanToken}`)
            .field("documentType", "nin");

        expect(response.status).toBe(400);
        expect(mockUploadStream).not.toHaveBeenCalled();
    });

    it("rejects a document whose binary signature does not match its MIME type", async () => {
        const response = await request(app)
            .post("/api/artisans/me/verification")
            .set("Authorization", `Bearer ${artisanToken}`)
            .field("documentType", "nin")
            .attach("document", Buffer.from("not a real image"), {
                filename: "identity.jpg",
                contentType: "image/jpeg"
            });

        expect(response.status).toBe(400);
        expect(mockUploadStream).not.toHaveBeenCalled();

        const verification = await ArtisanVerification.findOne({
            artisan: artisan._id
        });

        expect(verification).toBeNull();
    });

    it("accepts a valid artisan submission without automatically verifying the artisan", async () => {
        const response = await request(app)
            .post("/api/artisans/me/verification")
            .set("Authorization", `Bearer ${artisanToken}`)
            .field("documentType", "nin")
            .attach("document", validJpeg, {
                filename: "identity.jpg",
                contentType: "image/jpeg"
            });

        expect(response.status).toBe(201);
        expect(response.body.success).toBe(true);
        expect(response.body.verification.status).toBe("pending");
        expect(response.body.verification.documentType).toBe("nin");

        // Private Cloudinary document metadata must not be returned.
        expect(response.body.verification.document).toBeUndefined();
        expect(JSON.stringify(response.body)).not.toContain("publicId");

        const verification = await ArtisanVerification.findOne({
            artisan: artisan._id
        });

        expect(verification).not.toBeNull();
        expect(verification.status).toBe("pending");
        expect(verification.document.publicId).toBe(
            "craftad/verification/test-document"
        );

        const updatedArtisan = await User.findById(artisan._id);

        expect(updatedArtisan.isVerified).toBe(false);
        expect(mockUploadStream).toHaveBeenCalledTimes(1);
    });

    it("rejects an unsupported identity document type", async () => {
        const response = await request(app)
            .post("/api/artisans/me/verification")
            .set("Authorization", `Bearer ${artisanToken}`)
            .field("documentType", "utility_bill")
            .attach("document", validJpeg, {
                filename: "identity.jpg",
                contentType: "image/jpeg"
            });

        expect(response.status).toBe(400);
        expect(mockUploadStream).not.toHaveBeenCalled();

        const verification = await ArtisanVerification.findOne({
            artisan: artisan._id
        });

        expect(verification).toBeNull();
    });
    it("returns not_submitted for an artisan without a verification record", async () => {
        const response = await request(app)
            .get("/api/artisans/me/verification")
            .set("Authorization", `Bearer ${artisanToken}`);

        expect(response.status).toBe(200);
        expect(response.body.success).toBe(true);

        expect(response.body.verification).toEqual({
            status: "not_submitted",
            documentType: null,
            submittedAt: null,
            reviewedAt: null,
            rejectionReason: null
        });
    });

    it("rejects verification status requests without authentication", async () => {
        const response = await request(app)
            .get("/api/artisans/me/verification");

        expect(response.status).toBe(401);
    });

    it("rejects customers requesting artisan verification status", async () => {
        const response = await request(app)
            .get("/api/artisans/me/verification")
            .set("Authorization", `Bearer ${customerToken}`);

        expect(response.status).toBe(403);
    });

    it("returns verification status without exposing private document metadata", async () => {
        await ArtisanVerification.create({
            artisan: artisan._id,
            status: "pending",
            documentType: "nin",
            document: {
                publicId: "craftad/verification/private-document",
                resourceType: "image",
                format: "jpg",
                mimeType: "image/jpeg",
                size: 1024
            },
            submittedAt: new Date()
        });

        const response = await request(app)
            .get("/api/artisans/me/verification")
            .set("Authorization", `Bearer ${artisanToken}`);

        expect(response.status).toBe(200);
        expect(response.body.verification.status).toBe("pending");

        expect(response.body.verification.document).toBeUndefined();
        expect(JSON.stringify(response.body)).not.toContain("publicId");
        expect(JSON.stringify(response.body)).not.toContain("private-document");
    });
    it("returns not_submitted for an artisan without a verification record", async () => {
        const response = await request(app)
            .get("/api/artisans/me/verification")
            .set("Authorization", `Bearer ${artisanToken}`);

        expect(response.status).toBe(200);
        expect(response.body.success).toBe(true);

        expect(response.body.verification).toEqual({
            status: "not_submitted",
            documentType: null,
            submittedAt: null,
            reviewedAt: null,
            rejectionReason: null
        });
    });

    it("rejects verification status requests without authentication", async () => {
        const response = await request(app)
            .get("/api/artisans/me/verification");

        expect(response.status).toBe(401);
    });

    it("rejects customers requesting artisan verification status", async () => {
        const response = await request(app)
            .get("/api/artisans/me/verification")
            .set("Authorization", `Bearer ${customerToken}`);

        expect(response.status).toBe(403);
    });

    it("returns verification status without exposing private document metadata", async () => {
        await ArtisanVerification.create({
            artisan: artisan._id,
            status: "pending",
            documentType: "nin",
            document: {
                publicId: "craftad/verification/private-document",
                resourceType: "image",
                format: "jpg",
                mimeType: "image/jpeg",
                size: 1024
            },
            submittedAt: new Date()
        });

        const response = await request(app)
            .get("/api/artisans/me/verification")
            .set("Authorization", `Bearer ${artisanToken}`);

        expect(response.status).toBe(200);
        expect(response.body.verification.status).toBe("pending");

        expect(response.body.verification.document).toBeUndefined();
        expect(JSON.stringify(response.body)).not.toContain("publicId");
        expect(JSON.stringify(response.body)).not.toContain("private-document");
    });
});
