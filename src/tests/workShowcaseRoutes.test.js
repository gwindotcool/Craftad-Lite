require("./setup");

process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";

jest.mock("../services/workShowcaseService", () => ({
    createShowcase: jest.fn(),
    updateShowcase: jest.fn(),
    requestConsent: jest.fn(),
    getCustomerConsentRequests: jest.fn(),
    getCustomerConsentPreview: jest.fn(),
    respondToConsent: jest.fn(),
    withdrawConsent: jest.fn(),
    getPublicShowcases: jest.fn(),
    getArtisanShowcases: jest.fn(),
}));

const request = require("supertest");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");

const app = require("../../app");

const User = require("../models/User");
const ArtisanProfile = require("../models/ArtisanProfile");

const showcaseService = require("../services/workShowcaseService");

describe("Work Showcase Routes", () => {
    let artisan;
    let customer;
    let profile;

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
        role = "customer",
        isActive = true
    }) => User.create({
        fullName,
        email,
        password: "password123",
        role,
        isActive
    });

    const createProfile = async ({
        user,
        isPublic = false
    }) => ArtisanProfile.create({
        user: user._id,
        skills: ["Electrical repairs"],
        yearsOfExperience: 5,
        bio: "Experienced electrician",
        serviceAreas: ["Ibadan"],
        serviceRadiusKm: 15,
        location: {
            type: "Point",
            coordinates: [3.3792, 6.5244]
        },
        isPublic
    });

    const makeShowcase = (overrides = {}) => ({
        _id: new mongoose.Types.ObjectId(),
        description: "Completed electrical installation and testing.",
        status: "draft",
        version: 1,
        stagedMedia: [
            {
                assetId: "private-asset-id",
                publicId: "private-cloudinary-id",
                sha256: "a".repeat(64)
            }
        ],
        customer: customer._id,
        artisan: artisan._id,
        artisanProfile: profile._id,
        job: new mongoose.Types.ObjectId(),
        consentHistory: [
            {
                decision: "approved",
                reason: "Private internal history"
            }
        ],
        consentRequestedAt: null,
        publishedAt: null,
        withdrawnAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...overrides
    });

    beforeEach(async () => {
        jest.clearAllMocks();

        artisan = await createUser({
            fullName: "Showcase Artisan",
            email: "showcase-artisan@test.com",
            role: "artisan"
        });

        customer = await createUser({
            fullName: "Showcase Customer",
            email: "showcase-customer@test.com"
        });

        profile = await createProfile({
            user: artisan
        });
    });

    describe("Artisan endpoints", () => {
        it("requires authentication to list an artisan's showcases", async () => {
            const response = await request(app)
                .get("/api/work-showcases/mine");

            expect(response.status).toBe(401);
            expect(showcaseService.getArtisanShowcases).not.toHaveBeenCalled();
        });

        it("rejects customers attempting to list artisan showcases", async () => {
            const response = await request(app)
                .get("/api/work-showcases/mine")
                .set("Authorization", `Bearer ${createToken(customer)}`);

            expect(response.status).toBe(403);
            expect(showcaseService.getArtisanShowcases).not.toHaveBeenCalled();
        });

        it("allows an artisan to list their own showcases", async () => {
            showcaseService.getArtisanShowcases.mockResolvedValue({
                items: [
                    {
                        id: new mongoose.Types.ObjectId(),
                        description: "Completed electrical installation.",
                        status: "pending_consent",
                        mediaCount: 1,
                        job: {
                            id: new mongoose.Types.ObjectId(),
                            title: "Electrical repair",
                            category: "electrician",
                            location: "Lagos",
                            status: "customer_confirmed"
                        },
                        images: [
                            {
                                url: "https://example.com/signed-image",
                                expiresInSeconds: 300
                            }
                        ]
                    }
                ],
                pagination: {
                    page: 1,
                    limit: 10,
                    total: 1,
                    pages: 1
                }
            });

            const response = await request(app)
                .get("/api/work-showcases/mine?page=1&limit=10")
                .set("Authorization", `Bearer ${createToken(artisan)}`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.items).toHaveLength(1);

            expect(showcaseService.getArtisanShowcases)
                .toHaveBeenCalledWith({
                    artisanUserId: artisan._id.toString(),
                    page: "1",
                    limit: "10"
                });
        });
        it("requires authentication to create a showcase", async () => {
            const response = await request(app)
                .post("/api/work-showcases");

            expect(response.status).toBe(401);
            expect(showcaseService.createShowcase).not.toHaveBeenCalled();
        });

        it("rejects customers attempting to create showcases", async () => {
            const response = await request(app)
                .post("/api/work-showcases")
                .set("Authorization", `Bearer ${createToken(customer)}`);

            expect(response.status).toBe(403);
            expect(showcaseService.createShowcase).not.toHaveBeenCalled();
        });

        it("rejects customers attempting to edit showcases", async () => {
            const response = await request(app)
                .patch(`/api/work-showcases/${new mongoose.Types.ObjectId()}`)
                .set("Authorization", `Bearer ${createToken(customer)}`)
                .send({
                    description: "Updated showcase description"
                });

            expect(response.status).toBe(403);
            expect(showcaseService.updateShowcase).not.toHaveBeenCalled();
        });

        it("rejects customers attempting to request consent", async () => {
            const response = await request(app)
                .post(`/api/work-showcases/${new mongoose.Types.ObjectId()}/request-consent`)
                .set("Authorization", `Bearer ${createToken(customer)}`);

            expect(response.status).toBe(403);
            expect(showcaseService.requestConsent).not.toHaveBeenCalled();
        });
    });

    describe("Customer consent endpoints", () => {
        it("requires authentication to list consent requests", async () => {
            const response = await request(app)
                .get("/api/work-showcases/customer/consent-requests");

            expect(response.status).toBe(401);
            expect(showcaseService.getCustomerConsentRequests).not.toHaveBeenCalled();
        });

        it("rejects artisans attempting to list customer consent requests", async () => {
            const response = await request(app)
                .get("/api/work-showcases/customer/consent-requests")
                .set("Authorization", `Bearer ${createToken(artisan)}`);

            expect(response.status).toBe(403);
            expect(showcaseService.getCustomerConsentRequests).not.toHaveBeenCalled();
        });

        it("allows customers to list their consent requests", async () => {
            showcaseService.getCustomerConsentRequests.mockResolvedValue({
                items: [
                    {
                        showcaseId: new mongoose.Types.ObjectId(),
                        artisan: {
                            id: artisan._id,
                            name: artisan.fullName
                        },
                        description: "Completed electrical installation.",
                        version: 2,
                        requestedAt: new Date(),
                        imageCount: 2
                    }
                ],
                pagination: {
                    page: 1,
                    limit: 10,
                    total: 1,
                    pages: 1
                }
            });

            const response = await request(app)
                .get("/api/work-showcases/customer/consent-requests?page=1&limit=10")
                .set("Authorization", `Bearer ${createToken(customer)}`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.items).toHaveLength(1);

            expect(showcaseService.getCustomerConsentRequests)
                .toHaveBeenCalledWith({
                    customerUserId: customer._id.toString(),
                    page: "1",
                    limit: "10"
                });
        });

        it("allows customers to retrieve a consent preview", async () => {
            const showcaseId = new mongoose.Types.ObjectId();

            showcaseService.getCustomerConsentPreview.mockResolvedValue({
                showcaseId,
                description: "Completed electrical installation.",
                version: 2,
                requestedAt: new Date(),
                images: [
                    {
                        url: "https://example.com/signed-preview",
                        expiresInSeconds: 300
                    }
                ]
            });

            const response = await request(app)
                .get(`/api/work-showcases/${showcaseId}/consent-preview`)
                .set("Authorization", `Bearer ${createToken(customer)}`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.preview.images).toHaveLength(1);

            expect(showcaseService.getCustomerConsentPreview)
                .toHaveBeenCalledWith({
                    customerUserId: customer._id.toString(),
                    showcaseId: showcaseId.toString()
                });
        });

        it("rejects artisans attempting to approve or reject consent", async () => {
            const response = await request(app)
                .post(`/api/work-showcases/${new mongoose.Types.ObjectId()}/consent`)
                .set("Authorization", `Bearer ${createToken(artisan)}`)
                .send({
                    decision: "approved"
                });

            expect(response.status).toBe(403);
            expect(showcaseService.respondToConsent).not.toHaveBeenCalled();
        });

        it("allows customers to approve a showcase", async () => {
            const showcase = makeShowcase({
                status: "published"
            });

            showcaseService.respondToConsent.mockResolvedValue(showcase);

            const response = await request(app)
                .post(`/api/work-showcases/${showcase._id}/consent`)
                .set("Authorization", `Bearer ${createToken(customer)}`)
                .send({
                    decision: "approved"
                });

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.showcase.status).toBe("published");

            expect(showcaseService.respondToConsent)
                .toHaveBeenCalledWith({
                    customerUserId: customer._id.toString(),
                    showcaseId: showcase._id.toString(),
                    decision: "approved",
                    reason: undefined
                });
        });

        it("does not expose internal showcase fields in consent responses", async () => {
            const showcase = makeShowcase({
                status: "published"
            });

            showcaseService.respondToConsent.mockResolvedValue(showcase);

            const response = await request(app)
                .post(`/api/work-showcases/${showcase._id}/consent`)
                .set("Authorization", `Bearer ${createToken(customer)}`)
                .send({
                    decision: "approved"
                });

            expect(response.status).toBe(200);

            const returnedShowcase = response.body.showcase;

            expect(returnedShowcase).toHaveProperty("id");
            expect(returnedShowcase).toHaveProperty("mediaCount", 1);

            expect(returnedShowcase).not.toHaveProperty("customer");
            expect(returnedShowcase).not.toHaveProperty("artisan");
            expect(returnedShowcase).not.toHaveProperty("artisanProfile");
            expect(returnedShowcase).not.toHaveProperty("job");
            expect(returnedShowcase).not.toHaveProperty("stagedMedia");
            expect(returnedShowcase).not.toHaveProperty("consentHistory");
        });

        it("allows customers to withdraw consent", async () => {
            const showcase = makeShowcase({
                status: "withdrawn",
                withdrawnAt: new Date()
            });

            showcaseService.withdrawConsent.mockResolvedValue(showcase);

            const response = await request(app)
                .post(`/api/work-showcases/${showcase._id}/withdraw-consent`)
                .set("Authorization", `Bearer ${createToken(customer)}`)
                .send({
                    reason: "I no longer want this work displayed."
                });

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.showcase.status).toBe("withdrawn");

            expect(showcaseService.withdrawConsent)
                .toHaveBeenCalledWith({
                    customerUserId: customer._id.toString(),
                    showcaseId: showcase._id.toString(),
                    reason: "I no longer want this work displayed."
                });
        });
    });

    describe("Public artisan showcase endpoint", () => {
        it("returns 404 for a private artisan profile", async () => {
            showcaseService.getPublicShowcases.mockResolvedValue({
                items: [],
                pagination: {
                    page: 1,
                    limit: 10,
                    total: 0,
                    pages: 0
                }
            });

            const response = await request(app)
                .get(`/api/artisans/public/${artisan._id}/work-showcases`);

            expect(response.status).toBe(404);
            expect(showcaseService.getPublicShowcases).not.toHaveBeenCalled();
        });

        it("returns 404 for an inactive artisan", async () => {
            artisan.isActive = false;
            await artisan.save();

            profile.isPublic = true;
            await profile.save();

            const response = await request(app)
                .get(`/api/artisans/public/${artisan._id}/work-showcases`);

            expect(response.status).toBe(404);
            expect(showcaseService.getPublicShowcases).not.toHaveBeenCalled();
        });

        it("allows public access to showcases for an active public artisan", async () => {
            profile.isPublic = true;
            await profile.save();

            showcaseService.getPublicShowcases.mockResolvedValue({
                items: [
                    {
                        id: new mongoose.Types.ObjectId(),
                        description: "Completed electrical installation.",
                        publishedAt: new Date(),
                        images: [
                            {
                                url: "https://example.com/signed-image",
                                expiresInSeconds: 300
                            }
                        ]
                    }
                ],
                pagination: {
                    page: 1,
                    limit: 10,
                    total: 1,
                    pages: 1
                }
            });

            const response = await request(app)
                .get(`/api/artisans/public/${artisan._id}/work-showcases`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.items).toHaveLength(1);
            expect(response.body.items[0].images[0].expiresInSeconds)
                .toBe(300);

            expect(showcaseService.getPublicShowcases)
                .toHaveBeenCalledWith({
                    artisanProfileId: profile._id,
                    page: undefined,
                    limit: undefined
                });
        });
    });
});
