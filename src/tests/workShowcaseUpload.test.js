require("./setup");

const express = require("express");
const request = require("supertest");

const uploadWorkShowcaseImages = require("../middleware/workShowcaseUpload");
const uploadWorkShowcaseImagesOptional = uploadWorkShowcaseImages.optional;

const createApp = () => {
    const app = express();

    app.post(
        "/upload",
        uploadWorkShowcaseImages,
        (req, res) => {
            res.status(200).json({
                success: true,
                count: req.files.length,
                files: req.files.map((file) => ({
                    originalname: file.originalname,
                    mimetype: file.mimetype,
                    size: file.size
                }))
            });
        }
    );

    app.use((error, req, res, next) => {
        res.status(error.statusCode || 500).json({
            success: false,
            message: error.message
        });
    });

    return app;
};
const createOptionalApp = () => {
    const app = express();

    app.patch(
        "/upload",
        uploadWorkShowcaseImagesOptional,
        (req, res) => {
            res.status(200).json({
                success: true,
                description: req.body.description || null,
                count: req.files.length
            });
        }
    );

    app.use((error, req, res, next) => {
        res.status(error.statusCode || 500).json({
            success: false,
            message: error.message
        });
    });

    return app;
};

const createJpegBuffer = () =>
    Buffer.concat([
        Buffer.from([0xff, 0xd8, 0xff]),
        Buffer.alloc(20)
    ]);

const createPngBuffer = () =>
    Buffer.concat([
        Buffer.from([
            0x89, 0x50, 0x4e, 0x47,
            0x0d, 0x0a, 0x1a, 0x0a
        ]),
        Buffer.alloc(20)
    ]);

const createWebpBuffer = () =>
    Buffer.concat([
        Buffer.from("RIFF"),
        Buffer.alloc(4),
        Buffer.from("WEBP"),
        Buffer.alloc(20)
    ]);

describe("Work Showcase Upload Middleware", () => {
    let app;

    beforeEach(() => {
        app = createApp();
    });

    describe("Successful uploads", () => {
        it("should accept a valid JPEG image", async () => {
            const response = await request(app)
                .post("/upload")
                .attach("images", createJpegBuffer(), {
                    filename: "work.jpg",
                    contentType: "image/jpeg"
                });

            expect(response.statusCode).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.count).toBe(1);
            expect(response.body.files[0].mimetype).toBe("image/jpeg");
        });

        it("should accept a valid PNG image", async () => {
            const response = await request(app)
                .post("/upload")
                .attach("images", createPngBuffer(), {
                    filename: "work.png",
                    contentType: "image/png"
                });

            expect(response.statusCode).toBe(200);
            expect(response.body.count).toBe(1);
        });

        it("should accept a valid WebP image", async () => {
            const response = await request(app)
                .post("/upload")
                .attach("images", createWebpBuffer(), {
                    filename: "work.webp",
                    contentType: "image/webp"
                });

            expect(response.statusCode).toBe(200);
            expect(response.body.count).toBe(1);
        });

        it("should accept multiple valid images", async () => {
            const response = await request(app)
                .post("/upload")
                .attach("images", createJpegBuffer(), {
                    filename: "one.jpg",
                    contentType: "image/jpeg"
                })
                .attach("images", createPngBuffer(), {
                    filename: "two.png",
                    contentType: "image/png"
                })
                .attach("images", createWebpBuffer(), {
                    filename: "three.webp",
                    contentType: "image/webp"
                });

            expect(response.statusCode).toBe(200);
            expect(response.body.count).toBe(3);
        });

        it("should accept exactly 10 images", async () => {
            let uploadRequest = request(app).post("/upload");

            for (let index = 0; index < 10; index += 1) {
                uploadRequest = uploadRequest.attach(
                    "images",
                    createJpegBuffer(),
                    {
                        filename: `work-${index}.jpg`,
                        contentType: "image/jpeg"
                    }
                );
            }

            const response = await uploadRequest;

            expect(response.statusCode).toBe(200);
            expect(response.body.count).toBe(10);
        });
    });

    describe("Upload validation", () => {
        it("should reject a request without images", async () => {
            const response = await request(app)
                .post("/upload");

            expect(response.statusCode).toBe(400);
            expect(response.body.success).toBe(false);
            expect(response.body.message).toBe(
                "At least one showcase image is required."
            );
        });

        it("should reject unsupported MIME types", async () => {
            const response = await request(app)
                .post("/upload")
                .attach("images", Buffer.from("not an image"), {
                    filename: "document.pdf",
                    contentType: "application/pdf"
                });

            expect(response.statusCode).toBe(400);
            expect(response.body.message).toMatch(
                /Only JPEG, PNG, and WebP/
            );
        });

        it("should reject a file whose actual type differs from its MIME type", async () => {
            const response = await request(app)
                .post("/upload")
                .attach("images", createPngBuffer(), {
                    filename: "fake.jpg",
                    contentType: "image/jpeg"
                });

            expect(response.statusCode).toBe(400);
            expect(response.body.message).toMatch(
                /does not match its declared file type/
            );
        });

        it("should reject an image larger than 5 MB", async () => {
            const oversizedBuffer = Buffer.concat([
                createJpegBuffer(),
                Buffer.alloc(5 * 1024 * 1024)
            ]);

            const response = await request(app)
                .post("/upload")
                .attach("images", oversizedBuffer, {
                    filename: "large.jpg",
                    contentType: "image/jpeg"
                });

            expect(response.statusCode).toBe(400);
            expect(response.body.message).toBe(
                "Each showcase image must be 5 MB or smaller."
            );
        });

        it("should reject more than 10 images", async () => {
            let uploadRequest = request(app).post("/upload");

            for (let index = 0; index < 11; index += 1) {
                uploadRequest = uploadRequest.attach(
                    "images",
                    createJpegBuffer(),
                    {
                        filename: `work-${index}.jpg`,
                        contentType: "image/jpeg"
                    }
                );
            }

            const response = await uploadRequest;

            expect(response.statusCode).toBe(400);
            expect(response.body.message).toBe(
                "A showcase can contain no more than 10 images."
            );
        });

        it("should reject files sent under the wrong field name", async () => {
            const response = await request(app)
                .post("/upload")
                .attach("image", createJpegBuffer(), {
                    filename: "work.jpg",
                    contentType: "image/jpeg"
                });

            expect(response.statusCode).toBe(400);
            expect(response.body.message).toBe(
                "Upload images using the images field."
            );
        });
    });
    describe("Optional image uploads", () => {
        it("should allow a description-only update", async () => {
            const optionalApp = createOptionalApp();

            const response = await request(optionalApp)
                .patch("/upload")
                .field("description", "Updated showcase description");

            expect(response.statusCode).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.description).toBe(
                "Updated showcase description"
            );
            expect(response.body.count).toBe(0);
        });

        it("should allow an update with replacement images", async () => {
            const optionalApp = createOptionalApp();

            const response = await request(optionalApp)
                .patch("/upload")
                .field("description", "Updated showcase description")
                .attach("images", createJpegBuffer(), {
                    filename: "replacement.jpg",
                    contentType: "image/jpeg"
                });

            expect(response.statusCode).toBe(200);
            expect(response.body.count).toBe(1);
        });

        it("should reject unsupported text fields", async () => {
            const optionalApp = createOptionalApp();

            const response = await request(optionalApp)
                .patch("/upload")
                .field("unexpected", "not allowed");

            expect(response.statusCode).toBe(400);
            expect(response.body.message).toMatch(
                /field is not supported/
            );
        });
    });
});