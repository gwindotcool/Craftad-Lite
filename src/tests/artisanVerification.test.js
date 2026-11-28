
const { Writable } = require("stream");

jest.mock("../config/cloudinary", () => jest.fn());

const getCloudinary = require("../config/cloudinary");

const {
    uploadVerificationDocument,
    deleteVerificationDocument,
    generateVerificationDocumentUrl
} = require("../services/artisanVerificationService");

describe("Artisan Verification Service", () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe("uploadVerificationDocument", () => {
        test("uploads an identity document to authenticated Cloudinary storage", async () => {
            const originalBuffer = Buffer.from([
                0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10,
                0x41, 0x42, 0x43, 0x44
            ]);

            const receivedChunks = [];

            const cloudinaryResult = {
                public_id: "craftad/verification/test-document",
                format: "jpg",
                resource_type: "image"
            };

            const mockUploadStream = jest.fn((options, callback) => {
                expect(options).toEqual({
                    folder: "craftad/verification",
                    resource_type: "image",
                    type: "authenticated"
                });

                return new Writable({
                    write(chunk, encoding, done) {
                        receivedChunks.push(Buffer.from(chunk));
                        done();
                    },

                    final(done) {
                        callback(null, cloudinaryResult);
                        done();
                    }
                });
            });

            getCloudinary.mockReturnValue({
                uploader: {
                    upload_stream: mockUploadStream
                }
            });

            const file = {
                buffer: originalBuffer,
                mimetype: "image/jpeg",
                size: originalBuffer.length,
                originalname: "identity.jpg"
            };

            const result = await uploadVerificationDocument(file);

            expect(mockUploadStream).toHaveBeenCalledTimes(1);
            expect(receivedChunks.length).toBe(1);
            expect(Buffer.concat(receivedChunks)).toEqual(originalBuffer);

            expect(result).toEqual({
                publicId: "craftad/verification/test-document",
                resourceType: "image",
                format: "jpg",
                mimeType: "image/jpeg",
                size: originalBuffer.length
            });
        });

        test("rejects a missing or invalid file", async () => {
            await expect(
                uploadVerificationDocument(null)
            ).rejects.toMatchObject({
                statusCode: 400
            });

            await expect(
                uploadVerificationDocument({
                    buffer: "not-a-buffer",
                    mimetype: "image/jpeg",
                    size: 100
                })
            ).rejects.toMatchObject({
                statusCode: 400
            });

            expect(getCloudinary).not.toHaveBeenCalled();
        });

        test("rejects unsupported document types", async () => {
            await expect(
                uploadVerificationDocument({
                    buffer: Buffer.from("some file"),
                    mimetype: "application/zip",
                    size: 9
                })
            ).rejects.toMatchObject({
                statusCode: 400
            });

            expect(getCloudinary).not.toHaveBeenCalled();
        });

        test("rejects SVG files even though they are image files", async () => {
            await expect(
                uploadVerificationDocument({
                    buffer: Buffer.from("<svg></svg>"),
                    mimetype: "image/svg+xml",
                    size: 11
                })
            ).rejects.toMatchObject({
                statusCode: 400
            });

            expect(getCloudinary).not.toHaveBeenCalled();
        });

        test("propagates Cloudinary upload errors", async () => {
            const uploadError = new Error("Cloudinary upload failed");

            const mockUploadStream = jest.fn((options, callback) => {
                return new Writable({
                    write(chunk, encoding, done) {
                        done();
                    },

                    final(done) {
                        callback(uploadError);
                        done();
                    }
                });
            });

            getCloudinary.mockReturnValue({
                uploader: {
                    upload_stream: mockUploadStream
                }
            });

            await expect(
                uploadVerificationDocument({
                    buffer: Buffer.from([0xff, 0xd8, 0xff]),
                    mimetype: "image/jpeg",
                    size: 3
                })
            ).rejects.toThrow("Cloudinary upload failed");
        });

        test("rejects incomplete Cloudinary upload metadata", async () => {
            const mockUploadStream = jest.fn((options, callback) => {
                return new Writable({
                    write(chunk, encoding, done) {
                        done();
                    },

                    final(done) {
                        callback(null, {
                            public_id: "craftad/verification/test-document",
                            resource_type: "image"
                        });
                        done();
                    }
                });
            });

            getCloudinary.mockReturnValue({
                uploader: {
                    upload_stream: mockUploadStream
                }
            });

            await expect(
                uploadVerificationDocument({
                    buffer: Buffer.from([0xff, 0xd8, 0xff]),
                    mimetype: "image/jpeg",
                    size: 3
                })
            ).rejects.toThrow(
                "Cloudinary returned incomplete verification document metadata."
            );
        });
    });

    describe("deleteVerificationDocument", () => {
        test("deletes a document from authenticated Cloudinary storage", async () => {
            const mockDestroy = jest.fn().mockResolvedValue({
                result: "ok"
            });

            getCloudinary.mockReturnValue({
                uploader: {
                    destroy: mockDestroy
                }
            });

            await deleteVerificationDocument({
                publicId: "craftad/verification/test-document",
                resourceType: "image"
            });

            expect(mockDestroy).toHaveBeenCalledWith(
                "craftad/verification/test-document",
                {
                    resource_type: "image",
                    type: "authenticated",
                    invalidate: true
                }
            );
        });

        test("does not fail when the document is already missing", async () => {
            const mockDestroy = jest.fn().mockResolvedValue({
                result: "not found"
            });

            getCloudinary.mockReturnValue({
                uploader: {
                    destroy: mockDestroy
                }
            });

            await expect(
                deleteVerificationDocument({
                    publicId: "craftad/verification/missing-document",
                    resourceType: "image"
                })
            ).resolves.toBeUndefined();
        });

        test("rejects when Cloudinary cannot confirm deletion", async () => {
            const mockDestroy = jest.fn().mockResolvedValue({
                result: "error"
            });

            getCloudinary.mockReturnValue({
                uploader: {
                    destroy: mockDestroy
                }
            });

            await expect(
                deleteVerificationDocument({
                    publicId: "craftad/verification/test-document",
                    resourceType: "image"
                })
            ).rejects.toThrow(
                "Cloudinary could not confirm deletion of the verification document."
            );
        });
    });

    describe("generateVerificationDocumentUrl", () => {
        test("generates a temporary authenticated document URL", () => {
            const mockPrivateDownloadUrl = jest.fn().mockReturnValue(
                "https://example.com/private-document"
            );

            getCloudinary.mockReturnValue({
                utils: {
                    private_download_url: mockPrivateDownloadUrl
                }
            });

            const beforeGeneration = Math.floor(Date.now() / 1000);

            const result = generateVerificationDocumentUrl({
                publicId: "craftad/verification/test-document",
                resourceType: "image",
                format: "jpg"
            });

            expect(result).toBe(
                "https://example.com/private-document"
            );

            expect(mockPrivateDownloadUrl).toHaveBeenCalledWith(
                "craftad/verification/test-document",
                "jpg",
                expect.objectContaining({
                    resource_type: "image",
                    type: "authenticated",
                    expires_at: expect.any(Number)
                })
            );

            const options = mockPrivateDownloadUrl.mock.calls[0][2];

            expect(options.expires_at).toBeGreaterThan(beforeGeneration);
            expect(options.expires_at - beforeGeneration).toBeLessThanOrEqual(300);
        });

        test("rejects invalid document metadata", () => {
            expect(() => {
                generateVerificationDocumentUrl({
                    publicId: "craftad/verification/test-document",
                    resourceType: "image",
                    format: "exe"
                });
            }).toThrow("Invalid verification document metadata.");
        });
    });
});
