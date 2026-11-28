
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

const mongoose = require("mongoose");

const User = require("../models/User");
const Admin = require("../models/Admin");
const ArtisanVerification = require("../models/ArtisanVerification");
const ArtisanProfile = require("../models/ArtisanProfile");
const Job = require("../models/Job");
const Review = require("../models/Review");
const { recalculateArtisanTier } = require("../services/artisanTierService");

const createArtisan = async (isVerified = false) => {
    return User.create({
        fullName: "Test Artisan",
        email: "artisan@example.com",
        password: "Password123!",
        role: "artisan",
        isVerified
    });
};

const createAdmin = async (role = "moderator") => {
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

const createVerification = async (artisan, status = "under_review") => {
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

describe("Admin Verification Decisions", () => {
    let artisan;

    beforeEach(async () => {
        artisan = await createArtisan();
    });

    const createArtisanProfile = async () => {
        return ArtisanProfile.create({
            user: artisan._id,
            skills: ["Electrical repairs"],
            yearsOfExperience: 5,
            location: {
                type: "Point",
                coordinates: [3.3792, 6.5244]
            }
        });
    };

    const createPerformance = async (profile) => {
        const customer = await User.create({
            fullName: "Test Customer",
            email: "customer@example.com",
            password: "Password123!",
            role: "customer"
        });

        // Create three verified completed jobs.
        for (let i = 0; i < 3; i += 1) {
            await Job.create({
                customer: customer._id,
                title: `Electrical repair ${i + 1}`,
                description: "Completed electrical repair",
                category: "electrician",
                location: "Lagos",
                status: "customer_confirmed",
                assignedArtisan: profile._id,
                verifiedWork: {
                    isVerified: true,
                    verifiedAt: new Date(),
                    escrow: new mongoose.Types.ObjectId(),
                    payoutTransaction: new mongoose.Types.ObjectId()
                }
            });
        }

        // Reviews use separate jobs so they don't inflate verified job counts.
        for (let i = 0; i < 2; i += 1) {
            const job = await Job.create({
                customer: customer._id,
                title: `Reviewed electrical repair ${i + 1}`,
                description: "Job associated with a review",
                category: "electrician",
                location: "Lagos",
                status: "customer_confirmed",
                assignedArtisan: profile._id
            });

            await Review.create({
                customer: customer._id,
                artisan: artisan._id,
                job: job._id,
                rating: 4,
                comment: "Good work"
            });
        }
    };

    describe("PATCH /api/admin/verification/:artisanId/approve", () => {
        it("allows a super admin to approve an artisan and synchronize User.isVerified", async () => {
            const verification = await createVerification(artisan);
            const { admin, token } = await createAdmin("super_admin");

            const response = await request(app)
                .patch(`/api/admin/verification/${artisan._id}/approve`)
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.verification.status).toBe("approved");
            expect(response.body.verification.reviewedBy).toBe(
                admin._id.toString()
            );

            const updatedVerification =
                await ArtisanVerification.findById(verification._id);

            const updatedArtisan = await User.findById(artisan._id);

            expect(updatedVerification.status).toBe("approved");
            expect(updatedVerification.reviewedBy.toString()).toBe(
                admin._id.toString()
            );
            expect(updatedVerification.reviewedAt).toBeInstanceOf(Date);
            expect(updatedArtisan.isVerified).toBe(true);
        });

        it("does not approve a submission that is still pending", async () => {
            await createVerification(artisan, "pending");
            const { token } = await createAdmin();

            const response = await request(app)
                .patch(`/api/admin/verification/${artisan._id}/approve`)
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(409);

            const updatedArtisan = await User.findById(artisan._id);
            expect(updatedArtisan.isVerified).toBe(false);
        });

        it("does not approve an already rejected submission", async () => {
            await createVerification(artisan, "rejected");
            const { token } = await createAdmin();

            const response = await request(app)
                .patch(`/api/admin/verification/${artisan._id}/approve`)
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(409);

            const updatedArtisan = await User.findById(artisan._id);
            expect(updatedArtisan.isVerified).toBe(false);
        });
        it("keeps reputation unchanged when identity verification is approved", async () => {
            const profile = await createArtisanProfile();
            await createPerformance(profile);

            const profileBeforeDecision = await recalculateArtisanTier({
                artisanUserId: artisan._id
            });

            expect(profileBeforeDecision.tier).toBe("developing_professional");

            const verification = await createVerification(artisan);
            const { token } = await createAdmin("super_admin");

            const response = await request(app)
                .patch(`/api/admin/verification/${artisan._id}/approve`)
                .set("Authorization", `Bearer ${token}`);

            expect(response.status).toBe(200);

            const updatedProfile = await ArtisanProfile.findById(profile._id);
            const updatedVerification =
                await ArtisanVerification.findById(verification._id);

            expect(updatedVerification.status).toBe("approved");

            expect(updatedProfile.tier).toBe("developing_professional");
            expect(updatedProfile.totalJobsCompleted).toBe(3);
            expect(updatedProfile.totalReviews).toBe(2);
            expect(updatedProfile.ratingAverage).toBe(4);
        });
    });

    describe("PATCH /api/admin/verification/:artisanId/reject", () => {
        it("allows a moderator to reject an artisan and save the reason", async () => {
            const verification = await createVerification(artisan);
            const { admin, token } = await createAdmin("moderator");

            const response = await request(app)
                .patch(`/api/admin/verification/${artisan._id}/reject`)
                .set("Authorization", `Bearer ${token}`)
                .send({
                    rejectionReason: "The submitted identity document is unclear."
                });

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.verification.status).toBe("rejected");
            expect(response.body.verification.rejectionReason).toBe(
                "The submitted identity document is unclear."
            );

            const updatedVerification =
                await ArtisanVerification.findById(verification._id);

            const updatedArtisan = await User.findById(artisan._id);

            expect(updatedVerification.status).toBe("rejected");
            expect(updatedVerification.reviewedBy.toString()).toBe(
                admin._id.toString()
            );
            expect(updatedVerification.reviewedAt).toBeInstanceOf(Date);
            expect(updatedArtisan.isVerified).toBe(false);
        });

        it("requires a rejection reason", async () => {
            await createVerification(artisan);
            const { token } = await createAdmin();

            const response = await request(app)
                .patch(`/api/admin/verification/${artisan._id}/reject`)
                .set("Authorization", `Bearer ${token}`)
                .send({ rejectionReason: "   " });

            expect(response.status).toBe(400);

            const verification = await ArtisanVerification.findOne({
                artisan: artisan._id
            });

            expect(verification.status).toBe("under_review");
        });

        it("does not reject an already approved submission", async () => {
            await createVerification(artisan, "approved");
            const { token } = await createAdmin();

            const response = await request(app)
                .patch(`/api/admin/verification/${artisan._id}/reject`)
                .set("Authorization", `Bearer ${token}`)
                .send({ rejectionReason: "Test rejection" });

            expect(response.status).toBe(409);
        });
        it("keeps reputation unchanged when identity verification is rejected", async () => {
            const profile = await createArtisanProfile();
            await createPerformance(profile);

            const profileBeforeDecision = await recalculateArtisanTier({
                artisanUserId: artisan._id
            });

            expect(profileBeforeDecision.tier).toBe("developing_professional");

            const verification = await createVerification(artisan);
            const { token } = await createAdmin("moderator");

            const response = await request(app)
                .patch(`/api/admin/verification/${artisan._id}/reject`)
                .set("Authorization", `Bearer ${token}`)
                .send({
                    rejectionReason: "The submitted identity document is unclear."
                });

            expect(response.status).toBe(200);

            const updatedProfile = await ArtisanProfile.findById(profile._id);
            const updatedVerification =
                await ArtisanVerification.findById(verification._id);

            expect(updatedVerification.status).toBe("rejected");

            expect(updatedProfile.tier).toBe("developing_professional");
            expect(updatedProfile.totalJobsCompleted).toBe(3);
            expect(updatedProfile.totalReviews).toBe(2);
            expect(updatedProfile.ratingAverage).toBe(4);
        });
    });

    describe("Transaction safety", () => {
        it("rolls back approval if updating the artisan account fails", async () => {
            const verification = await createVerification(artisan);
            const { token } = await createAdmin("super_admin");

            const updateSpy = jest
                .spyOn(User, "findOneAndUpdate")
                .mockRejectedValueOnce(
                    new Error("Simulated user update failure")
                );

            try {
                const response = await request(app)
                    .patch(`/api/admin/verification/${artisan._id}/approve`)
                    .set("Authorization", `Bearer ${token}`);

                expect(response.status).toBe(500);

                const unchangedVerification =
                    await ArtisanVerification.findById(verification._id);

                const unchangedArtisan = await User.findById(artisan._id);

                expect(unchangedVerification.status).toBe("under_review");
                expect(unchangedVerification.reviewedAt).toBeNull();
                expect(unchangedArtisan.isVerified).toBe(false);
            } finally {
                updateSpy.mockRestore();
            }
        });
    });
});
