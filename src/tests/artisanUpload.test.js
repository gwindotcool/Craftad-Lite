const express = require("express");
const request = require("supertest");

const uploadArtisanImage = require("../middleware/artisanUpload");

const MAX_FILE_SIZE = 5 * 1024 * 1024;

const createTestApp = () => {
    const app = express();

    app.post("/upload", uploadArtisanImage, (req, res) => {
        res.status(200).json({
            success: true,
            filename: req.file.originalname,
            mimetype: req.file.mimetype
        });
    });

    app.use((err, req, res, next) => {
        res.status(err.statusCode || 500).json({
            success: false,
            message: err.message
        });
    });

    return app;
};

describe("Artisan image upload middleware", () => {
    let app;

    beforeEach(() => {
        app = createTestApp();
    });

    it("accepts a valid JPEG image", async () => {
        const jpeg = Buffer.from([
            0xff, 0xd8, 0xff, 0xe0,
            0x00, 0x10, 0x4a, 0x46,
            0x49, 0x46, 0x00, 0x01
        ]);

        const response = await request(app)
            .post("/upload")
            .attach("image", jpeg, {
                filename: "portfolio.jpg",
                contentType: "image/jpeg"
            });

        expect(response.status).toBe(200);
        expect(response.body.success).toBe(true);
        expect(response.body.mimetype).toBe("image/jpeg");
    });

    it("rejects unsupported MIME types", async () => {
        const file = Buffer.from("not an image file");

        const response = await request(app)
            .post("/upload")
            .attach("image", file, {
                filename: "document.pdf",
                contentType: "application/pdf"
            });

        expect(response.status).toBe(400);
        expect(response.body.success).toBe(false);
        expect(response.body.message).toMatch(/JPEG, PNG, and WebP/i);
    });

    it("rejects an image with a spoofed MIME type", async () => {
        const png = Buffer.from([
            0x89, 0x50, 0x4e, 0x47,
            0x0d, 0x0a, 0x1a, 0x0a,
            0x00, 0x00, 0x00, 0x00
        ]);

        const response = await request(app)
            .post("/upload")
            .attach("image", png, {
                filename: "fake.jpg",
                contentType: "image/jpeg"
            });

        expect(response.status).toBe(400);
        expect(response.body.success).toBe(false);
        expect(response.body.message).toMatch(/does not match/i);
    });

    it("rejects files larger than 5 MB", async () => {
        const oversizedFile = Buffer.alloc(MAX_FILE_SIZE + 1, 0xff);

        const response = await request(app)
            .post("/upload")
            .attach("image", oversizedFile, {
                filename: "large.jpg",
                contentType: "image/jpeg"
            });

        expect(response.status).toBe(400);
        expect(response.body.success).toBe(false);
        expect(response.body.message).toMatch(/5 MB or smaller/i);
    });

    it("rejects requests without an image", async () => {
        const response = await request(app)
            .post("/upload");

        expect(response.status).toBe(400);
        expect(response.body.success).toBe(false);
        expect(response.body.message).toMatch(/image is required/i);
    });
});
