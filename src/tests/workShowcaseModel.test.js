require("./setup");

const mongoose = require("mongoose");

const User = require("../models/User");
const Job = require("../models/Job");
const ArtisanProfile = require("../models/ArtisanProfile");
const WorkShowcase = require("../models/WorkShowcase");

describe("WorkShowcase Model", () => {
    let customer;
    let artisan;
    let artisanProfile;
    let job;

    const createJob = async () => {
        return Job.create({
            customer: customer._id,
            title: "Repair electrical wiring",
            description: "Repair damaged electrical wiring",
            category: "electrician",
            location: "Lagos",
            status: "customer_confirmed",
            assignedArtisan: artisanProfile._id,
            verifiedWork: {
                isVerified: true,
                verifiedAt: new Date(),
                escrow: new mongoose.Types.ObjectId(),
                payoutTransaction: new mongoose.Types.ObjectId()
            }
        });
    };

    const createShowcase = (overrides = {}) => {
        return WorkShowcase.create({
            job: job._id,
            customer: customer._id,
            artisan: artisan._id,
            artisanProfile: artisanProfile._id,
            description: "Repaired and replaced the damaged electrical wiring.",
            ...overrides
        });
    };

    beforeEach(async () => {
        customer = await User.create({
            fullName: "Test Customer",
            email: "customer@test.com",
            password: "password123",
            role: "customer"
        });

        artisan = await User.create({
            fullName: "Test Artisan",
            email: "artisan@test.com",
            password: "password123",
            role: "artisan"
        });

        artisanProfile = await ArtisanProfile.create({
            user: artisan._id,
            skills: ["electrical repairs"],
            yearsOfExperience: 5,
            location: {
                type: "Point",
                coordinates: [3.3792, 6.5244]
            }
        });

        job = await createJob();
    });

    describe("Successful creation", () => {
        it("should create a showcase with draft status by default", async () => {
            const showcase = await createShowcase();

            expect(showcase).toBeDefined();
            expect(showcase.status).toBe("draft");
            expect(showcase.version).toBe(1);
            expect(showcase.stagedMedia).toHaveLength(0);
            expect(showcase.consentHistory).toHaveLength(0);
            expect(showcase.publishedAt).toBeNull();
        });

        it("should store the correct job, customer and artisan references", async () => {
            const showcase = await createShowcase();

            expect(showcase.job.toString()).toBe(job._id.toString());
            expect(showcase.customer.toString()).toBe(customer._id.toString());
            expect(showcase.artisan.toString()).toBe(artisan._id.toString());
            expect(showcase.artisanProfile.toString()).toBe(
                artisanProfile._id.toString()
            );
        });

        it("should store staged image metadata without a public URL", async () => {
            const showcase = await createShowcase({
                stagedMedia: [
                    {
                        assetId: "asset-001",
                        publicId: "craftad/showcases/private/image-001",
                        resourceType: "image",
                        format: "jpg",
                        mimeType: "image/jpeg",
                        size: 1024,
                        sha256: "a".repeat(64)
                    }
                ]
            });

            expect(showcase.stagedMedia).toHaveLength(1);
            expect(showcase.stagedMedia[0].assetId).toBe("asset-001");
            expect(showcase.stagedMedia[0].publicId).toContain("private");
            expect(showcase.stagedMedia[0].toObject()).not.toHaveProperty("url");
        });

        it("should store a consent decision and its exact content snapshot", async () => {
            const decidedAt = new Date();

            const showcase = await createShowcase({
                status: "published",
                consentHistory: [
                    {
                        version: 1,
                        descriptionSnapshot:
                            "Repaired and replaced the damaged electrical wiring.",
                        mediaAssetIds: ["asset-001"],
                        mediaHashes: ["a".repeat(64)],
                        decision: "approved",
                        decidedBy: customer._id,
                        decidedAt
                    }
                ]
            });

            expect(showcase.consentHistory).toHaveLength(1);
            expect(showcase.consentHistory[0].decision).toBe("approved");
            expect(showcase.consentHistory[0].version).toBe(1);
            expect(showcase.consentHistory[0].mediaAssetIds).toEqual([
                "asset-001"
            ]);
        });
        it("should store the exact pending consent snapshot", async () => {
            const requestedAt = new Date();

            const showcase = await createShowcase({
                status: "pending_consent",
                stagedMedia: [
                    {
                        assetId: "asset-001",
                        publicId: "craftad/showcases/private/image-001",
                        resourceType: "image",
                        format: "jpg",
                        mimeType: "image/jpeg",
                        size: 1024,
                        sha256: "a".repeat(64)
                    }
                ],
                consentSnapshot: {
                    version: 1,
                    description:
                        "Repaired and replaced the damaged electrical wiring.",
                    mediaAssetIds: ["asset-001"],
                    mediaHashes: ["a".repeat(64)],
                    requestedAt
                },
                consentRequestedAt: requestedAt
            });

            expect(showcase.consentSnapshot.version).toBe(1);
            expect(showcase.consentSnapshot.mediaAssetIds).toEqual([
                "asset-001"
            ]);
            expect(showcase.consentSnapshot.mediaHashes).toEqual([
                "a".repeat(64)
            ]);
        });
    });

    describe("Required fields and validation", () => {
        it("should reject a showcase without a job reference", async () => {
            await expect(
                createShowcase({ job: undefined })
            ).rejects.toThrow();
        });

        it("should reject a showcase without a customer reference", async () => {
            await expect(
                createShowcase({ customer: undefined })
            ).rejects.toThrow();
        });

        it("should reject a showcase without an artisan reference", async () => {
            await expect(
                createShowcase({ artisan: undefined })
            ).rejects.toThrow();
        });

        it("should reject a showcase without a description", async () => {
            await expect(
                createShowcase({ description: undefined })
            ).rejects.toThrow();
        });

        it("should reject a description shorter than 10 characters", async () => {
            await expect(
                createShowcase({ description: "Too short" })
            ).rejects.toThrow();
        });

        it("should reject an unsupported showcase status", async () => {
            await expect(
                createShowcase({ status: "public" })
            ).rejects.toThrow();
        });

        it("should reject more than 10 staged images", async () => {
            const stagedMedia = Array.from({ length: 11 }, (_, index) => ({
                assetId: `asset-${index}`,
                publicId: `craftad/showcases/private/image-${index}`,
                resourceType: "image",
                format: "jpg",
                mimeType: "image/jpeg",
                size: 1024,
                sha256: index.toString(16).padStart(64, "0")
            }));

            await expect(
                createShowcase({ stagedMedia })
            ).rejects.toThrow();
        });

        it("should reject an image larger than 5 MB", async () => {
            await expect(
                createShowcase({
                    stagedMedia: [
                        {
                            assetId: "asset-001",
                            publicId: "craftad/showcases/private/image-001",
                            resourceType: "image",
                            format: "jpg",
                            mimeType: "image/jpeg",
                            size: 5 * 1024 * 1024 + 1,
                            sha256: "a".repeat(64)
                        }
                    ]
                })
            ).rejects.toThrow();
        });

        it("should reject an invalid SHA-256 hash", async () => {
            await expect(
                createShowcase({
                    stagedMedia: [
                        {
                            assetId: "asset-001",
                            publicId: "craftad/showcases/private/image-001",
                            resourceType: "image",
                            format: "jpg",
                            mimeType: "image/jpeg",
                            size: 1024,
                            sha256: "not-a-valid-hash"
                        }
                    ]
                })
            ).rejects.toThrow();
        });
    });

    describe("Unique job constraint", () => {
        it("should prevent more than one showcase for the same job", async () => {
            await createShowcase();

            await expect(createShowcase()).rejects.toMatchObject({
                code: 11000
            });
        });

        it("should allow separate showcases for separate jobs", async () => {
            await createShowcase();

            const anotherJob = await createJob();

            const secondShowcase = await createShowcase({
                job: anotherJob._id
            });

            expect(secondShowcase).toBeDefined();
            expect(secondShowcase.job.toString()).toBe(
                anotherJob._id.toString()
            );
        });
    });
});