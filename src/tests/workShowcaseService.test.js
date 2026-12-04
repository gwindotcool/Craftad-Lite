require("./setup");

jest.mock("../services/workShowcaseMediaService", () => ({
    uploadWorkShowcaseImages: jest.fn(),
    deleteOrQueueWorkShowcaseMedia: jest.fn().mockResolvedValue(undefined),
    generateWorkShowcasePreviewUrl: jest.fn(
        (media) => `https://preview.test/${media.assetId}`
    )
}));

jest.mock("../utils/notification", () =>
    jest.fn().mockResolvedValue(null)
);

const mongoose = require("mongoose");

const User = require("../models/User");
const Job = require("../models/Job");
const ArtisanProfile = require("../models/ArtisanProfile");
const WorkShowcase = require("../models/WorkShowcase");

const mediaService = require("../services/workShowcaseMediaService");
const createNotification = require("../utils/notification");

const {
    createShowcase,
    updateShowcase,
    requestConsent,
    getCustomerConsentRequests,
    getCustomerConsentPreview,
    respondToConsent,
    withdrawConsent,
    getArtisanShowcases,
    getPublicShowcases
} = require("../services/workShowcaseService");

describe("Work Showcase Service", () => {
    let artisan;
    let customer;
    let anotherCustomer;
    let artisanProfile;
    let job;

    const description = "Completed electrical installation and testing.";

    const media = [
        {
            assetId: "asset-001",
            publicId: "craftad/work-showcases/image-001",
            resourceType: "image",
            format: "jpg",
            mimeType: "image/jpeg",
            size: 1024,
            sha256: "a".repeat(64)
        }
    ];

    const createDraft = async (overrides = {}) => {
        return WorkShowcase.create({
            job: job._id,
            customer: customer._id,
            artisan: artisan._id,
            artisanProfile: artisanProfile._id,
            description,
            stagedMedia: media,
            status: "draft",
            version: 1,
            ...overrides
        });
    };

    const submitForConsent = async (showcase) => {
        return requestConsent({
            artisanUserId: artisan._id,
            showcaseId: showcase._id
        });
    };

    const approveShowcase = async (showcase) => {
        await submitForConsent(showcase);

        return respondToConsent({
            customerUserId: customer._id,
            showcaseId: showcase._id,
            decision: "approved"
        });
    };

    beforeEach(async () => {
        jest.clearAllMocks();

        mediaService.uploadWorkShowcaseImages.mockResolvedValue(media);
        mediaService.deleteOrQueueWorkShowcaseMedia.mockResolvedValue(undefined);
        mediaService.generateWorkShowcasePreviewUrl.mockImplementation(
            (item) => `https://preview.test/${item.assetId}`
        );
        createNotification.mockResolvedValue(null);

        customer = await User.create({
            fullName: "Test Customer",
            email: "showcase-customer@test.com",
            password: "password123",
            role: "customer"
        });

        anotherCustomer = await User.create({
            fullName: "Another Customer",
            email: "showcase-customer-two@test.com",
            password: "password123",
            role: "customer"
        });

        artisan = await User.create({
            fullName: "Test Artisan",
            email: "showcase-artisan@test.com",
            password: "password123",
            role: "artisan"
        });

        artisanProfile = await ArtisanProfile.create({
            user: artisan._id,
            skills: ["Electrical repairs"],
            yearsOfExperience: 5,
            isPublic: true,
            location: {
                type: "Point",
                coordinates: [3.3792, 6.5244]
            }
        });

        job = await Job.create({
            customer: customer._id,
            title: "Electrical repair",
            description: "Repair damaged electrical wiring",
            category: "electrician",
            location: "Lagos",
            status: "paid",
            assignedArtisan: artisanProfile._id,
            verifiedWork: {
                isVerified: true,
                verifiedAt: new Date(),
                escrow: new mongoose.Types.ObjectId(),
                payoutTransaction: new mongoose.Types.ObjectId()
            }
        });
    });

    describe("createShowcase", () => {
        it("creates a draft for eligible verified work", async () => {
            const showcase = await createShowcase({
                artisanUserId: artisan._id,
                jobId: job._id,
                description,
                files: [{ originalname: "work.jpg" }]
            });

            expect(showcase.status).toBe("draft");
            expect(showcase.version).toBe(1);
            expect(showcase.description).toBe(description);
            expect(showcase.stagedMedia).toHaveLength(1);
            expect(showcase.consentSnapshot).toBeNull();

            expect(
                showcase.customer.toString()
            ).toBe(customer._id.toString());

            expect(
                showcase.artisanProfile.toString()
            ).toBe(artisanProfile._id.toString());

            expect(
                mediaService.uploadWorkShowcaseImages
            ).toHaveBeenCalledTimes(1);
        });

        it("rejects a job that has not been verified", async () => {
            job.verifiedWork.isVerified = false;
            await job.save();

            await expect(
                createShowcase({
                    artisanUserId: artisan._id,
                    jobId: job._id,
                    description,
                    files: [{}]
                })
            ).rejects.toThrow(
                "Only jobs with verified, successfully paid work qualify for a showcase."
            );

            expect(
                mediaService.uploadWorkShowcaseImages
            ).not.toHaveBeenCalled();
        });

        it("rejects an artisan who was not assigned to the job", async () => {
            const anotherArtisan = await User.create({
                fullName: "Another Artisan",
                email: "showcase-artisan-two@test.com",
                password: "password123",
                role: "artisan"
            });

            await ArtisanProfile.create({
                user: anotherArtisan._id,
                skills: ["Plumbing"],
                yearsOfExperience: 3,
                isPublic: true,
                location: {
                    type: "Point",
                    coordinates: [3.3792, 6.5244]
                }
            });

            await expect(
                createShowcase({
                    artisanUserId: anotherArtisan._id,
                    jobId: job._id,
                    description,
                    files: [{}]
                })
            ).rejects.toThrow(
                "You are not the artisan assigned to this job."
            );
        });

        it("rejects a second showcase for the same job", async () => {
            await createDraft();

            await expect(
                createShowcase({
                    artisanUserId: artisan._id,
                    jobId: job._id,
                    description,
                    files: [{}]
                })
            ).rejects.toThrow(
                "A showcase already exists for this job."
            );

            expect(
                mediaService.uploadWorkShowcaseImages
            ).not.toHaveBeenCalled();
        });

        it("cleans up uploaded media when database creation fails", async () => {
            const databaseError = new Error("Database write failed");

            const createSpy = jest
                .spyOn(WorkShowcase, "create")
                .mockRejectedValueOnce(databaseError);

            try {
                await expect(
                    createShowcase({
                        artisanUserId: artisan._id,
                        jobId: job._id,
                        description,
                        files: [{}]
                    })
                ).rejects.toBe(databaseError);

                expect(
                    mediaService.uploadWorkShowcaseImages
                ).toHaveBeenCalledTimes(1);

                expect(
                    mediaService.deleteOrQueueWorkShowcaseMedia
                ).toHaveBeenCalledWith(media);
            } finally {
                createSpy.mockRestore();
            }
        });
    });
    describe("getArtisanShowcases", () => {
        it("returns only the signed-in artisan's showcases with safe job details", async () => {
            const showcase = await createDraft();

            const result = await getArtisanShowcases({
                artisanUserId: artisan._id
            });

            expect(result.items).toHaveLength(1);

            const item = result.items[0];

            expect(item.id.toString()).toBe(showcase._id.toString());
            expect(item.status).toBe("draft");
            expect(item.description).toBe(description);
            expect(item.mediaCount).toBe(1);

            expect(item.job).toEqual({
                id: job._id,
                title: job.title,
                category: job.category,
                location: job.location,
                status: job.status
            });

            expect(item.images).toEqual([
                {
                    url: "https://preview.test/asset-001",
                    expiresInSeconds: 300
                }
            ]);

            expect(item).not.toHaveProperty("customer");
            expect(item).not.toHaveProperty("artisan");
            expect(item).not.toHaveProperty("artisanProfile");
            expect(item).not.toHaveProperty("stagedMedia");
            expect(item).not.toHaveProperty("consentHistory");

            expect(result.pagination).toEqual({
                page: 1,
                limit: 10,
                total: 1,
                pages: 1
            });
        });

        it("does not return another artisan's showcases", async () => {
            await createDraft();

            const anotherArtisan = await User.create({
                fullName: "Another Artisan",
                email: "another-showcase-artisan@test.com",
                password: "password123",
                role: "artisan"
            });

            const anotherArtisanProfile = await ArtisanProfile.create({
                user: anotherArtisan._id,
                skills: ["Plumbing"],
                yearsOfExperience: 3,
                isPublic: true,
                location: {
                    type: "Point",
                    coordinates: [3.3792, 6.5244]
                }
            });

            const anotherJob = await Job.create({
                customer: customer._id,
                title: "Plumbing repair",
                description: "Repair a damaged plumbing connection",
                category: "plumber",
                location: "Lagos",
                status: "customer_confirmed",
                assignedArtisan: anotherArtisanProfile._id,
                verifiedWork: {
                    isVerified: true,
                    verifiedAt: new Date(),
                    escrow: new mongoose.Types.ObjectId(),
                    payoutTransaction: new mongoose.Types.ObjectId()
                }
            });

            await WorkShowcase.create({
                job: anotherJob._id,
                customer: customer._id,
                artisan: anotherArtisan._id,
                artisanProfile: anotherArtisanProfile._id,
                description,
                stagedMedia: media,
                status: "draft",
                version: 1
            });

            const result = await getArtisanShowcases({
                artisanUserId: artisan._id
            });

            expect(result.items).toHaveLength(1);
            expect(result.pagination.total).toBe(1);
            expect(result.items[0].job.title).toBe("Electrical repair");
        });
        it("caps pagination at 20 and reports the correct totals", async () => {
            for (let i = 0; i < 25; i += 1) {
                const showcaseJob = await Job.create({
                    customer: customer._id,
                    title: `Electrical repair ${i}`,
                    description: "Electrical installation work",
                    category: "electrician",
                    location: "Lagos",
                    status: "paid",
                    assignedArtisan: artisanProfile._id,
                    verifiedWork: {
                        isVerified: true,
                        verifiedAt: new Date(),
                        escrow: new mongoose.Types.ObjectId(),
                        payoutTransaction: new mongoose.Types.ObjectId()
                    }
                });

                await WorkShowcase.create({
                    job: showcaseJob._id,
                    customer: customer._id,
                    artisan: artisan._id,
                    artisanProfile: artisanProfile._id,
                    description,
                    stagedMedia: [],
                    status: "draft",
                    version: 1
                });
            }

            const result = await getArtisanShowcases({
                artisanUserId: artisan._id,
                page: 1,
                limit: 100
            });

            expect(result.items).toHaveLength(20);
            expect(result.pagination).toEqual({
                page: 1,
                limit: 20,
                total: 25,
                pages: 2
            });
        });
        it("rejects an invalid artisan ID", async () => {
            await expect(
                getArtisanShowcases({
                    artisanUserId: "invalid-id"
                })
            ).rejects.toThrow("Invalid artisan ID.");
        });
    });

    describe("updateShowcase", () => {
        it("increments the version and invalidates previous consent", async () => {
            const showcase = await createDraft({
                status: "rejected",
                consentSnapshot: {
                    version: 1,
                    description,
                    mediaAssetIds: ["asset-001"],
                    mediaHashes: ["a".repeat(64)],
                    requestedAt: new Date()
                }
            });

            const updated = await updateShowcase({
                artisanUserId: artisan._id,
                showcaseId: showcase._id,
                description: "Updated completed electrical installation."
            });

            expect(updated.version).toBe(2);
            expect(updated.status).toBe("draft");
            expect(updated.consentSnapshot).toBeNull();
            expect(updated.consentRequestedAt).toBeNull();
            expect(updated.description).toBe(
                "Updated completed electrical installation."
            );
        });
        it("rejects an empty update without invalidating approved consent", async () => {
            const showcase = await createDraft();

            await approveShowcase(showcase);

            await expect(
                updateShowcase({
                    artisanUserId: artisan._id,
                    showcaseId: showcase._id
                })
            ).rejects.toThrow(
                "No changes were provided. Update the description or replace the images."
            );

            const unchanged = await WorkShowcase.findById(showcase._id);

            expect(unchanged.status).toBe("published");
            expect(unchanged.version).toBe(1);
            expect(unchanged.consentSnapshot.version).toBe(1);
            expect(unchanged.publishedAt).toBeInstanceOf(Date);
            expect(
                mediaService.uploadWorkShowcaseImages
            ).not.toHaveBeenCalled();
        });

        it("rejects an unchanged description without invalidating approved consent", async () => {
            const showcase = await createDraft();

            await approveShowcase(showcase);

            await expect(
                updateShowcase({
                    artisanUserId: artisan._id,
                    showcaseId: showcase._id,
                    description
                })
            ).rejects.toThrow(
                "No changes were provided. Update the description or replace the images."
            );

            const unchanged = await WorkShowcase.findById(showcase._id);

            expect(unchanged.status).toBe("published");
            expect(unchanged.version).toBe(1);
            expect(unchanged.consentSnapshot.version).toBe(1);
            expect(unchanged.publishedAt).toBeInstanceOf(Date);
        });

        it("rejects an artisan editing another artisan's showcase", async () => {
            const showcase = await createDraft();

            await expect(
                updateShowcase({
                    artisanUserId: anotherCustomer._id,
                    showcaseId: showcase._id,
                    description
                })
            ).rejects.toThrow(
                "You cannot edit another artisan's showcase."
            );
        });

        it("cleans up replacement media if the atomic update loses a race", async () => {
            const showcase = await createDraft();

            const findOneAndUpdateSpy = jest
                .spyOn(WorkShowcase, "findOneAndUpdate")
                .mockResolvedValueOnce(null);

            try {
                await expect(
                    updateShowcase({
                        artisanUserId: artisan._id,
                        showcaseId: showcase._id,
                        description: "Replacement electrical installation.",
                        files: [{}]
                    })
                ).rejects.toThrow(
                    "This showcase changed while you were editing it."
                );

                expect(
                    mediaService.deleteOrQueueWorkShowcaseMedia
                ).toHaveBeenCalledWith(media);
            } finally {
                findOneAndUpdateSpy.mockRestore();
            }
        });
    });

    describe("requestConsent", () => {
        it("saves an exact snapshot and notifies the customer", async () => {
            const showcase = await createDraft();

            const result = await submitForConsent(showcase);

            expect(result.showcase.status).toBe("pending_consent");
            expect(result.showcase.consentSnapshot.version).toBe(1);
            expect(result.showcase.consentSnapshot.description).toBe(
                description
            );
            expect(
                result.showcase.consentSnapshot.mediaAssetIds
            ).toEqual(["asset-001"]);
            expect(
                result.showcase.consentSnapshot.mediaHashes
            ).toEqual(["a".repeat(64)]);

            expect(result.preview.description).toBe(description);
            expect(result.preview.images).toEqual([
                {
                    url: "https://preview.test/asset-001",
                    expiresInSeconds: 300
                }
            ]);

            expect(createNotification).toHaveBeenCalledTimes(1);
            expect(createNotification).toHaveBeenCalledWith(
                expect.objectContaining({
                    user: customer._id,
                    sender: artisan._id,
                    type: "WORK_SHOWCASE_CONSENT_REQUESTED"
                })
            );
        });

        it("does not change the database if preview generation fails", async () => {
            const showcase = await createDraft();

            mediaService.generateWorkShowcasePreviewUrl.mockImplementation(
                () => {
                    throw new Error("Preview generation failed");
                }
            );

            await expect(
                submitForConsent(showcase)
            ).rejects.toThrow("Preview generation failed");

            const unchanged = await WorkShowcase.findById(showcase._id);

            expect(unchanged.status).toBe("draft");
            expect(unchanged.consentSnapshot).toBeNull();
            expect(unchanged.consentRequestedAt).toBeNull();
            expect(createNotification).not.toHaveBeenCalled();
        });

        it("does not notify if the atomic update loses a race", async () => {
            const showcase = await createDraft();

            const findOneAndUpdateSpy = jest
                .spyOn(WorkShowcase, "findOneAndUpdate")
                .mockResolvedValueOnce(null);

            try {
                await expect(
                    submitForConsent(showcase)
                ).rejects.toThrow(
                    "This showcase changed while consent was being requested."
                );

                expect(createNotification).not.toHaveBeenCalled();
            } finally {
                findOneAndUpdateSpy.mockRestore();
            }
        });

        it("rejects a second consent request while one is pending", async () => {
            const showcase = await createDraft();

            await submitForConsent(showcase);

            await expect(
                submitForConsent(showcase)
            ).rejects.toThrow(
                "This showcase cannot currently be submitted for consent."
            );
        });

        it("rejects another artisan requesting consent", async () => {
            const showcase = await createDraft();

            await expect(
                requestConsent({
                    artisanUserId: anotherCustomer._id,
                    showcaseId: showcase._id
                })
            ).rejects.toThrow(
                "You cannot request consent for another artisan's showcase."
            );
        });
    });


    describe("getCustomerConsentRequests", () => {
        it("returns only the customer's pending consent requests", async () => {
            const showcase = await createDraft();
            await submitForConsent(showcase);
            const result = await getCustomerConsentRequests({
                customerUserId: customer._id
            });

            expect(result.items).toHaveLength(1);
            expect(result.items[0].showcaseId.toString()).toBe(
                showcase._id.toString()
            );
            expect(result.items[0].artisan.name).toBe("Test Artisan");
            expect(result.items[0].description).toBe(description);
            expect(result.items[0].version).toBe(1);
            expect(result.items[0].imageCount).toBe(1);

            expect(result.items[0]).not.toHaveProperty("customer");
            expect(result.items[0]).not.toHaveProperty("job");
            expect(result.items[0]).not.toHaveProperty("stagedMedia");
        });

        it("does not return another customer's consent requests", async () => {
            const showcase = await createDraft();
            await submitForConsent(showcase);

            const result = await getCustomerConsentRequests({
                customerUserId: anotherCustomer._id
            });

            expect(result.items).toHaveLength(0);
            expect(result.pagination.total).toBe(0);
        });

        it("does not return requests with stale consent snapshots", async () => {
            const showcase = await createDraft();
            await submitForConsent(showcase);

            await WorkShowcase.updateOne(
                { _id: showcase._id },
                {
                    $set: {
                        description: "Content changed after submission."
                    }
                }
            );

            const result = await getCustomerConsentRequests({
                customerUserId: customer._id
            });

            expect(result.items).toHaveLength(0);
            expect(result.pagination.total).toBe(0);
        });

        it("clamps pagination values to safe limits", async () => {
            const result = await getCustomerConsentRequests({
                customerUserId: customer._id,
                page: -5,
                limit: 100
            });

            expect(result.pagination.page).toBe(1);
            expect(result.pagination.limit).toBe(20);
        });
    });

    describe("getCustomerConsentPreview", () => {
        it("returns the exact submitted content and temporary image URLs", async () => {
            const showcase = await createDraft();
            await submitForConsent(showcase);

            const result = await getCustomerConsentPreview({
                customerUserId: customer._id,
                showcaseId: showcase._id
            });

            expect(result.showcaseId.toString()).toBe(
                showcase._id.toString()
            );
            expect(result.description).toBe(description);
            expect(result.version).toBe(1);
            expect(result.images).toEqual([
                {
                    url: "https://preview.test/asset-001",
                    expiresInSeconds: 300
                }
            ]);
        });

        it("rejects another customer's preview request", async () => {
            const showcase = await createDraft();
            await submitForConsent(showcase);

            await expect(
                getCustomerConsentPreview({
                    customerUserId: anotherCustomer._id,
                    showcaseId: showcase._id
                })
            ).rejects.toThrow("Pending consent request not found.");
        });

        it("rejects a preview after the request has been resolved", async () => {
            const showcase = await createDraft();
            await approveShowcase(showcase);

            await expect(
                getCustomerConsentPreview({
                    customerUserId: customer._id,
                    showcaseId: showcase._id
                })
            ).rejects.toThrow("Pending consent request not found.");
        });

        it("rejects stale content without generating preview URLs", async () => {
            const showcase = await createDraft();
            await submitForConsent(showcase);

            await WorkShowcase.updateOne(
                { _id: showcase._id },
                {
                    $set: {
                        description: "Different content after submission."
                    }
                }
            );

            mediaService.generateWorkShowcasePreviewUrl.mockClear();

            await expect(
                getCustomerConsentPreview({
                    customerUserId: customer._id,
                    showcaseId: showcase._id
                })
            ).rejects.toThrow(
                "The showcase content has changed. The artisan must submit it again for consent."
            );

            expect(
                mediaService.generateWorkShowcasePreviewUrl
            ).not.toHaveBeenCalled();
        });
    });


    describe("respondToConsent", () => {
        it("publishes the showcase after customer approval", async () => {
            const showcase = await createDraft();

            await submitForConsent(showcase);

            const approved = await respondToConsent({
                customerUserId: customer._id,
                showcaseId: showcase._id,
                decision: "approved"
            });

            expect(approved.status).toBe("published");
            expect(approved.publishedAt).toBeInstanceOf(Date);
            expect(approved.consentHistory).toHaveLength(1);
            expect(approved.consentHistory[0].decision).toBe("approved");
            expect(
                approved.consentHistory[0].descriptionSnapshot
            ).toBe(description);

            expect(createNotification).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    user: artisan._id,
                    sender: customer._id,
                    type: "WORK_SHOWCASE_CONSENT_APPROVED"
                })
            );
        });

        it("records rejection without publishing the showcase", async () => {
            const showcase = await createDraft();

            await submitForConsent(showcase);

            const rejected = await respondToConsent({
                customerUserId: customer._id,
                showcaseId: showcase._id,
                decision: "rejected",
                reason: "The photos do not show the completed work clearly."
            });

            expect(rejected.status).toBe("rejected");
            expect(rejected.publishedAt).toBeNull();
            expect(rejected.consentHistory[0].decision).toBe("rejected");
            expect(rejected.consentHistory[0].reason).toBe(
                "The photos do not show the completed work clearly."
            );
        });
        it("rejects a non-string consent reason", async () => {
            const showcase = await createDraft();
            await submitForConsent(showcase);

            await expect(
                respondToConsent({
                    customerUserId: customer._id,
                    showcaseId: showcase._id,
                    decision: "rejected",
                    reason: 123
                })
            ).rejects.toThrow("Consent reason must be a string.");

            const unchanged = await WorkShowcase.findById(showcase._id);

            expect(unchanged.status).toBe("pending_consent");
            expect(unchanged.consentHistory).toHaveLength(0);
        });

        it("rejects a consent reason longer than 1,000 characters", async () => {
            const showcase = await createDraft();
            await submitForConsent(showcase);

            await expect(
                respondToConsent({
                    customerUserId: customer._id,
                    showcaseId: showcase._id,
                    decision: "rejected",
                    reason: "a".repeat(1001)
                })
            ).rejects.toThrow(
                "Consent reason cannot exceed 1,000 characters."
            );

            const unchanged = await WorkShowcase.findById(showcase._id);

            expect(unchanged.status).toBe("pending_consent");
            expect(unchanged.consentHistory).toHaveLength(0);
        });

        it("rejects a decision from another customer", async () => {
            const showcase = await createDraft();

            await submitForConsent(showcase);

            await expect(
                respondToConsent({
                    customerUserId: anotherCustomer._id,
                    showcaseId: showcase._id,
                    decision: "approved"
                })
            ).rejects.toThrow(
                "You cannot respond to another customer's consent request."
            );
        });

        it("rejects invalid consent decisions", async () => {
            const showcase = await createDraft();

            await expect(
                respondToConsent({
                    customerUserId: customer._id,
                    showcaseId: showcase._id,
                    decision: "published"
                })
            ).rejects.toThrow(
                "Decision must be approved or rejected."
            );
        });

        it("rejects consent when the submitted content has changed", async () => {
            const showcase = await createDraft();

            await submitForConsent(showcase);

            await WorkShowcase.updateOne(
                { _id: showcase._id },
                {
                    $set: {
                        description: "Different content without new consent."
                    }
                }
            );

            await expect(
                respondToConsent({
                    customerUserId: customer._id,
                    showcaseId: showcase._id,
                    decision: "approved"
                })
            ).rejects.toThrow(
                "The showcase content has changed."
            );
        });

        it("rejects a second decision after the request has been resolved", async () => {
            const showcase = await createDraft();

            await submitForConsent(showcase);

            await respondToConsent({
                customerUserId: customer._id,
                showcaseId: showcase._id,
                decision: "approved"
            });

            await expect(
                respondToConsent({
                    customerUserId: customer._id,
                    showcaseId: showcase._id,
                    decision: "rejected"
                })
            ).rejects.toThrow(
                "This showcase is not awaiting consent."
            );
        });
    });

    describe("withdrawConsent", () => {
        it("withdraws publication and records the customer's decision", async () => {
            const showcase = await createDraft();

            await approveShowcase(showcase);

            const withdrawn = await withdrawConsent({
                customerUserId: customer._id,
                showcaseId: showcase._id,
                reason: "I no longer want these photos displayed."
            });

            expect(withdrawn.status).toBe("withdrawn");
            expect(withdrawn.publishedAt).toBeNull();
            expect(withdrawn.withdrawnAt).toBeInstanceOf(Date);
            expect(withdrawn.consentHistory).toHaveLength(2);
            expect(withdrawn.consentHistory[1].decision).toBe("withdrawn");
            expect(withdrawn.consentHistory[1].reason).toBe(
                "I no longer want these photos displayed."
            );

            expect(createNotification).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    user: artisan._id,
                    sender: customer._id,
                    type: "WORK_SHOWCASE_CONSENT_WITHDRAWN"
                })
            );
        });
        it("rejects withdrawal when the consent snapshot is stale", async () => {
            const showcase = await createDraft();

            await approveShowcase(showcase);

            const approved = await WorkShowcase.findById(showcase._id);
            const originalDescription =
                approved.consentSnapshot.description;

            await WorkShowcase.updateOne(
                { _id: showcase._id },
                {
                    $set: {
                        "consentSnapshot.description":
                            "A different consented description."
                    }
                }
            );

            await expect(
                withdrawConsent({
                    customerUserId: customer._id,
                    showcaseId: showcase._id
                })
            ).rejects.toThrow(
                "This showcase does not have active consent."
            );

            const unchanged = await WorkShowcase.findById(showcase._id);

            expect(unchanged.status).toBe("published");
            expect(unchanged.consentHistory).toHaveLength(1);
            expect(unchanged.consentSnapshot.description).toBe(
                "A different consented description."
            );
            expect(unchanged.consentSnapshot.description).not.toBe(
                originalDescription
            );
        });

        it("rejects withdrawal if the atomic update loses a race", async () => {
            const showcase = await createDraft();

            await approveShowcase(showcase);

            const notificationCountBeforeWithdrawal =
                createNotification.mock.calls.length;

            const findOneAndUpdateSpy = jest

                .spyOn(WorkShowcase, "findOneAndUpdate")
                .mockResolvedValueOnce(null);

            try {
                await expect(
                    withdrawConsent({
                        customerUserId: customer._id,
                        showcaseId: showcase._id
                    })
                ).rejects.toThrow(
                    "Consent has already changed. Refresh and try again."
                );

                expect(createNotification).toHaveBeenCalledTimes(
                    notificationCountBeforeWithdrawal
                );

                const unchanged = await WorkShowcase.findById(showcase._id);

                expect(unchanged.status).toBe("published");
                expect(unchanged.consentHistory).toHaveLength(1);
            } finally {
                findOneAndUpdateSpy.mockRestore();
            }
        });
        it("rejects a non-string withdrawal reason", async () => {
            const showcase = await createDraft();
            await approveShowcase(showcase);

            await expect(
                withdrawConsent({
                    customerUserId: customer._id,
                    showcaseId: showcase._id,
                    reason: 123
                })
            ).rejects.toThrow("Consent reason must be a string.");

            const unchanged = await WorkShowcase.findById(showcase._id);

            expect(unchanged.status).toBe("published");
            expect(unchanged.consentHistory).toHaveLength(1);
        });

        it("rejects a withdrawal reason longer than 1,000 characters", async () => {
            const showcase = await createDraft();
            await approveShowcase(showcase);

            await expect(
                withdrawConsent({
                    customerUserId: customer._id,
                    showcaseId: showcase._id,
                    reason: "a".repeat(1001)
                })
            ).rejects.toThrow(
                "Consent reason cannot exceed 1,000 characters."
            );

            const unchanged = await WorkShowcase.findById(showcase._id);

            expect(unchanged.status).toBe("published");
            expect(unchanged.consentHistory).toHaveLength(1);
        });

        it("rejects withdrawal by another customer", async () => {
            const showcase = await createDraft();

            await approveShowcase(showcase);

            await expect(
                withdrawConsent({
                    customerUserId: anotherCustomer._id,
                    showcaseId: showcase._id
                })
            ).rejects.toThrow(
                "You cannot withdraw another customer's consent."
            );
        });

        it("rejects repeated withdrawal", async () => {
            const showcase = await createDraft();

            await approveShowcase(showcase);

            await withdrawConsent({
                customerUserId: customer._id,
                showcaseId: showcase._id
            });

            await expect(
                withdrawConsent({
                    customerUserId: customer._id,
                    showcaseId: showcase._id
                })
            ).rejects.toThrow(
                "This showcase does not have active consent."
            );
        });
    });

    describe("getPublicShowcases", () => {
        it("returns only approved public showcase content", async () => {
            const showcase = await createDraft();

            await approveShowcase(showcase);

            const result = await getPublicShowcases({
                artisanProfileId: artisanProfile._id
            });

            expect(result.items).toHaveLength(1);
            expect(result.items[0].description).toBe(description);
            expect(result.items[0].images).toEqual([
                {
                    url: "https://preview.test/asset-001",
                    expiresInSeconds: 300
                }
            ]);

            expect(result.items[0]).not.toHaveProperty("customer");
            expect(result.items[0]).not.toHaveProperty("artisan");
            expect(result.items[0]).not.toHaveProperty("job");
            expect(result.items[0]).not.toHaveProperty("consentSnapshot");
            expect(result.items[0]).not.toHaveProperty("stagedMedia");
        });

        it("does not expose a showcase after consent is withdrawn", async () => {
            const showcase = await createDraft();

            await approveShowcase(showcase);

            await withdrawConsent({
                customerUserId: customer._id,
                showcaseId: showcase._id
            });

            const result = await getPublicShowcases({
                artisanProfileId: artisanProfile._id
            });

            expect(result.items).toHaveLength(0);
            expect(result.pagination.total).toBe(0);
        });

        it("does not expose published content if its consent snapshot is stale", async () => {
            const showcase = await createDraft();

            await approveShowcase(showcase);

            await WorkShowcase.updateOne(
                { _id: showcase._id },
                {
                    $set: {
                        description: "Changed after customer approval."
                    }
                }
            );

            mediaService.generateWorkShowcasePreviewUrl.mockClear();

            const result = await getPublicShowcases({
                artisanProfileId: artisanProfile._id
            });

            expect(result.items).toHaveLength(0);
            expect(result.pagination.total).toBe(0);
            expect(
                mediaService.generateWorkShowcasePreviewUrl
            ).not.toHaveBeenCalled();
        });
        it("fails closed when legacy showcase media is missing", async () => {
            const showcase = await createDraft();

            await approveShowcase(showcase);

            await WorkShowcase.collection.updateOne(
                { _id: showcase._id },
                {
                    $unset: {
                        stagedMedia: ""
                    }
                }
            );

            mediaService.generateWorkShowcasePreviewUrl.mockClear();

            const result = await getPublicShowcases({
                artisanProfileId: artisanProfile._id
            });

            expect(result.items).toHaveLength(0);
            expect(result.pagination.total).toBe(0);

            expect(
                mediaService.generateWorkShowcasePreviewUrl
            ).not.toHaveBeenCalled();
        });

        it("does not expose showcases when the artisan profile is private", async () => {
            const showcase = await createDraft();

            await approveShowcase(showcase);

            await ArtisanProfile.updateOne(
                { _id: artisanProfile._id },
                { $set: { isPublic: false } }
            );

            await expect(
                getPublicShowcases({
                    artisanProfileId: artisanProfile._id
                })
            ).rejects.toThrow(
                "Public artisan profile not found."
            );
        });
        it("never exposes drafts, pending consent, or rejected showcases publicly", async () => {
            const statuses = [
                "draft",
                "pending_consent",
                "rejected"
            ];

            for (const [index, status] of statuses.entries()) {
                const showcaseJob = await Job.create({
                    customer: customer._id,
                    title: `Showcase test job ${index}`,
                    description: "Electrical installation work",
                    category: "electrician",
                    location: "Lagos",
                    status: "paid",
                    assignedArtisan: artisanProfile._id,
                    verifiedWork: {
                        isVerified: true,
                        verifiedAt: new Date(),
                        escrow: new mongoose.Types.ObjectId(),
                        payoutTransaction: new mongoose.Types.ObjectId()
                    }
                });

                await WorkShowcase.create({
                    job: showcaseJob._id,
                    customer: customer._id,
                    artisan: artisan._id,
                    artisanProfile: artisanProfile._id,
                    description,
                    stagedMedia: media,
                    status,
                    version: 1,
                    consentRequestedAt:
                        status === "pending_consent" ? new Date() : null
                });
            }

            mediaService.generateWorkShowcasePreviewUrl.mockClear();

            const result = await getPublicShowcases({
                artisanProfileId: artisanProfile._id
            });

            expect(result.items).toHaveLength(0);
            expect(result.pagination.total).toBe(0);

            expect(
                mediaService.generateWorkShowcasePreviewUrl
            ).not.toHaveBeenCalled();
        });

        it("clamps pagination values to safe limits", async () => {
            const result = await getPublicShowcases({
                artisanProfileId: artisanProfile._id,
                page: -10,
                limit: 100
            });

            expect(result.pagination.page).toBe(1);
            expect(result.pagination.limit).toBe(20);
        });
    });
});
