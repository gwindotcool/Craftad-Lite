
require("./setup.js");

process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";

const { Writable } = require("stream");

jest.mock("../config/cloudinary", () => jest.fn());

const getCloudinary = require("../config/cloudinary");

const mongoose = require("mongoose");
const User = require("../models/User");
const ArtisanVerification = require("../models/ArtisanVerification");

const {submitVerification,getVerificationStatus} = require("../controllers/artisanVerificationController");

describe("Artisan Verification Controller", () => {
    let artisan;
    let mockUploadStream;
    let mockDestroy;
    let cloudinaryDocumentNumber;

    const createFile = () => {
        const buffer = Buffer.from([
            0xff, 0xd8, 0xff, 0xe0,
            0x00, 0x10, 0x41, 0x42
        ]);

        return {
            buffer,
            mimetype: "image/jpeg",
            size: buffer.length,
            originalname: "identity.jpg"
        };
    };

    const createRequest = (overrides = {}) => ({
        user: {
            id: artisan._id.toString()
        },
        body: {
            documentType: "nin"
        },
        file: createFile(),
        ...overrides
    });

    const createResponse = () => {
        const response = {};

        response.status = jest.fn().mockReturnValue(response);
        response.json = jest.fn().mockReturnValue(response);

        return response;
    };

    const configureCloudinary = () => {
        cloudinaryDocumentNumber = 0;

        mockUploadStream = jest.fn((options, callback) => {
            cloudinaryDocumentNumber += 1;

            const result = {
                public_id: `craftad/verification/test-${cloudinaryDocumentNumber}`,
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
    };

    beforeEach(async () => {
        configureCloudinary();

        artisan = await User.create({
            fullName: "Verification Test Artisan",
            email: "verification-artisan@test.com",
            password: "password123",
            role: "artisan"
        });
    });
    describe("getVerificationStatus", () => {
        test("returns not_submitted when the artisan has no verification record", async () => {
            const req = createRequest();
            const res = createResponse();
            const next = jest.fn();

            await getVerificationStatus(req, res, next);

            expect(next).not.toHaveBeenCalled();
            expect(res.status).toHaveBeenCalledWith(200);

            expect(res.json).toHaveBeenCalledWith({
                success: true,
                verification: {
                    status: "not_submitted",
                    documentType: null,
                    submittedAt: null,
                    reviewedAt: null,
                    rejectionReason: null
                }
            });
        });

        test("returns the current verification status without private document data", async () => {
            const submittedAt = new Date("2026-11-20T10:00:00.000Z");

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
                submittedAt
            });

            const req = createRequest();
            const res = createResponse();
            const next = jest.fn();

            await getVerificationStatus(req, res, next);

            expect(next).not.toHaveBeenCalled();
            expect(res.status).toHaveBeenCalledWith(200);

            const responseBody = res.json.mock.calls[0][0];

            expect(responseBody.verification).toEqual({
                status: "pending",
                documentType: "nin",
                submittedAt,
                reviewedAt: null,
                rejectionReason: null
            });

            expect(JSON.stringify(responseBody)).not.toContain("publicId");
            expect(JSON.stringify(responseBody)).not.toContain("private-document");
            expect(responseBody.verification.document).toBeUndefined();
            expect(responseBody.verification.submissionHistory).toBeUndefined();
        });

        test("returns rejection details when verification is rejected", async () => {
            const reviewedAt = new Date("2026-11-21T10:00:00.000Z");

            await ArtisanVerification.create({
                artisan: artisan._id,
                status: "rejected",
                documentType: "nin",
                document: {
                    publicId: "craftad/verification/rejected-document",
                    resourceType: "image",
                    format: "jpg",
                    mimeType: "image/jpeg",
                    size: 1024
                },
                submittedAt: new Date("2026-11-20T10:00:00.000Z"),
                reviewedAt,
                rejectionReason: "Document image is unclear."
            });

            const req = createRequest();
            const res = createResponse();
            const next = jest.fn();

            await getVerificationStatus(req, res, next);

            expect(next).not.toHaveBeenCalled();

            expect(res.json).toHaveBeenCalledWith(
                expect.objectContaining({
                    success: true,
                    verification: expect.objectContaining({
                        status: "rejected",
                        documentType: "nin",
                        reviewedAt,
                        rejectionReason: "Document image is unclear."
                    })
                })
            );
        });
    });

    describe("submitVerification", () => {
        test("submits an identity document and leaves the artisan unverified", async () => {
            const req = createRequest();
            const res = createResponse();
            const next = jest.fn();

            await submitVerification(req, res, next);

            expect(next).not.toHaveBeenCalled();

            expect(res.status).toHaveBeenCalledWith(201);
            expect(res.json).toHaveBeenCalledWith(
                expect.objectContaining({
                    success: true,
                    verification: expect.objectContaining({
                        status: "pending",
                        documentType: "nin"
                    })
                })
            );

            const verification = await ArtisanVerification.findOne({
                artisan: artisan._id
            });

            const updatedArtisan = await User.findById(artisan._id);

            expect(verification).not.toBeNull();
            expect(verification.status).toBe("pending");
            expect(verification.document.publicId)
                .toBe("craftad/verification/test-1");

            expect(updatedArtisan.isVerified).toBe(false);

            // The API response must not expose private storage metadata.
            const responseBody = res.json.mock.calls[0][0];

            expect(responseBody.verification.publicId).toBeUndefined();
            expect(responseBody.verification.document).toBeUndefined();
        });

        test("rejects an unsupported identity document type", async () => {
            const req = createRequest({
                body: {
                    documentType: "birth_certificate"
                }
            });

            const res = createResponse();
            const next = jest.fn();

            await submitVerification(req, res, next);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(next).not.toHaveBeenCalled();

            expect(mockUploadStream).not.toHaveBeenCalled();

            expect(
                await ArtisanVerification.countDocuments()
            ).toBe(0);
        });

        test("rejects a missing document", async () => {
            const req = createRequest({
                file: undefined
            });

            const res = createResponse();
            const next = jest.fn();

            await submitVerification(req, res, next);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(mockUploadStream).not.toHaveBeenCalled();

            expect(
                await ArtisanVerification.countDocuments()
            ).toBe(0);
        });

        test("preserves rejected submission history when an artisan resubmits", async () => {
            const oldDocument = {
                publicId: "craftad/verification/old-document",
                resourceType: "image",
                format: "jpg",
                mimeType: "image/jpeg",
                size: 1024
            };

            await ArtisanVerification.create({
                artisan: artisan._id,
                status: "rejected",
                documentType: "nin",
                document: oldDocument,
                submittedAt: new Date("2026-10-01T10:00:00.000Z"),
                reviewedAt: new Date("2026-10-02T10:00:00.000Z"),
                rejectionReason: "Document image is unclear."
            });

            const req = createRequest({
                body: {
                    documentType: "international_passport"
                }
            });

            const res = createResponse();
            const next = jest.fn();

            await submitVerification(req, res, next);

            expect(next).not.toHaveBeenCalled();
            expect(res.status).toHaveBeenCalledWith(201);

            const verification = await ArtisanVerification.findOne({
                artisan: artisan._id
            });

            expect(verification.status).toBe("pending");
            expect(verification.documentType)
                .toBe("international_passport");

            expect(verification.submissionHistory).toHaveLength(1);

            expect(verification.submissionHistory[0].document.publicId)
                .toBe("craftad/verification/old-document");

            expect(verification.submissionHistory[0].decision)
                .toBe("rejected");

            expect(verification.submissionHistory[0].rejectionReason)
                .toBe("Document image is unclear.");

            expect(verification.document.publicId)
                .toBe("craftad/verification/test-1");

            expect(verification.rejectionReason).toBeNull();
            const updatedArtisan = await User.findById(artisan._id);

            expect(updatedArtisan.isVerified).toBe(false);
        });

        test("blocks another submission while verification is pending", async () => {
            await ArtisanVerification.create({
                artisan: artisan._id,
                status: "pending",
                documentType: "nin",
                document: {
                    publicId: "craftad/verification/existing-document",
                    resourceType: "image",
                    format: "jpg",
                    mimeType: "image/jpeg",
                    size: 1024
                },
                submittedAt: new Date()
            });

            const req = createRequest();
            const res = createResponse();
            const next = jest.fn();

            await submitVerification(req, res, next);

            expect(next).toHaveBeenCalledWith(
                expect.objectContaining({
                    statusCode: 409
                })
            );

            // The new upload must be cleaned up after the conflict.
            expect(mockDestroy).toHaveBeenCalledWith(
                "craftad/verification/test-1",
                expect.objectContaining({
                    type: "authenticated"
                })
            );
        });

        test("does not allow an already approved artisan to resubmit", async () => {
            await ArtisanVerification.create({
                artisan: artisan._id,
                status: "approved",
                documentType: "nin",
                document: {
                    publicId: "craftad/verification/approved-document",
                    resourceType: "image",
                    format: "jpg",
                    mimeType: "image/jpeg",
                    size: 1024
                },
                submittedAt: new Date(),
                reviewedAt: new Date()
            });

            artisan.isVerified = true;
            await artisan.save();

            const req = createRequest();
            const res = createResponse();
            const next = jest.fn();

            await submitVerification(req, res, next);

            expect(next).toHaveBeenCalledWith(
                expect.objectContaining({
                    statusCode: 409
                })
            );

            const updatedArtisan = await User.findById(artisan._id);

            expect(updatedArtisan.isVerified).toBe(true);

            expect(mockDestroy).toHaveBeenCalled();
        });

        test("cleans up the uploaded document when the database transaction fails", async () => {
            const saveSpy = jest
                .spyOn(ArtisanVerification.prototype, "save")
                .mockRejectedValue(
                    new Error("Simulated database failure")
                );

            const req = createRequest();
            const res = createResponse();
            const next = jest.fn();

            try {
                await submitVerification(req, res, next);

                expect(next).toHaveBeenCalledWith(
                    expect.objectContaining({
                        message: "Simulated database failure"
                    })
                );

                expect(mockDestroy).toHaveBeenCalledWith(
                    "craftad/verification/test-1",
                    expect.objectContaining({
                        type: "authenticated",
                        invalidate: true
                    })
                );

                expect(
                    await ArtisanVerification.countDocuments()
                ).toBe(0);

                const updatedArtisan = await User.findById(artisan._id);

                expect(updatedArtisan.isVerified).toBe(false);
            } finally {
                saveSpy.mockRestore();
            }
        });
    });
});
