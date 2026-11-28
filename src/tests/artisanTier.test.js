
require("./setup");

const mongoose = require("mongoose");

const User = require("../models/User");
const Job = require("../models/Job");
const Review = require("../models/Review");
const ArtisanProfile = require("../models/ArtisanProfile");
const ArtisanVerification = require("../models/ArtisanVerification");

const {
    calculateArtisanTier,
    recalculateArtisanTier
} = require("../services/artisanTierService");

describe("Artisan Tier Service", () => {
    let artisan;
    let customer;
    let artisanProfile;

    beforeEach(async () => {
        artisan = await User.create({
            fullName: "Tier Test Artisan",
            email: "tier-artisan@test.com",
            password: "password123",
            role: "artisan"
        });

        customer = await User.create({
            fullName: "Tier Test Customer",
            email: "tier-customer@test.com",
            password: "password123",
            role: "customer"
        });

        artisanProfile = await ArtisanProfile.create({
            user: artisan._id,
            skills: ["Electrical repairs"],
            yearsOfExperience: 5,
            location: {
                type: "Point",
                coordinates: [3.3792, 6.5244]
            }
        });
    });

    const createVerifiedJob = async (status = "customer_confirmed") => {
        return Job.create({
            customer: customer._id,
            title: "Electrical repair",
            description: "Completed electrical repair",
            category: "electrician",
            location: "Lagos",
            status,
            assignedArtisan: artisanProfile._id,
            verifiedWork: {
                isVerified: true,
                verifiedAt: new Date(),
                escrow: new mongoose.Types.ObjectId(),
                payoutTransaction: new mongoose.Types.ObjectId()
            }
        });
    };

    const createReview = async (rating) => {
        // A review needs a job reference, but this fixture must
        // not create another verified completed job.
        const job = await Job.create({
            customer: customer._id,
            title: "Reviewed electrical repair",
            description: "Job associated with a review",
            category: "electrician",
            location: "Lagos",
            status: "customer_confirmed",
            assignedArtisan: artisanProfile._id
        });

        return Review.create({
            customer: customer._id,
            artisan: artisan._id,
            job: job._id,
            rating,
            comment: "Good work"
        });
    };

    const createPerformance = async ({
                                         jobs,
                                         ratings
                                     }) => {
        for (let i = 0; i < jobs; i += 1) {
            await createVerifiedJob();
        }

        for (const rating of ratings) {
            await createReview(rating);
        }
    };

    describe("calculateArtisanTier", () => {
        it("returns Starter when higher-tier requirements are not met", () => {
            const tier = calculateArtisanTier({
                totalJobsCompleted: 2,
                ratingAverage: 5,
                totalReviews: 10
            });

            expect(tier).toBe("starter");
        });

        it("returns Developing Professional at the exact minimum requirements", () => {
            const tier = calculateArtisanTier({
                totalJobsCompleted: 3,
                ratingAverage: 4.0,
                totalReviews: 2
            });

            expect(tier).toBe("developing_professional");
        });

        it("returns Professional at the exact minimum requirements", () => {
            const tier = calculateArtisanTier({
                totalJobsCompleted: 10,
                ratingAverage: 4.5,
                totalReviews: 5
            });

            expect(tier).toBe("professional");
        });

        it("returns Elite Artisan at the exact minimum requirements", () => {
            const tier = calculateArtisanTier({
                totalJobsCompleted: 30,
                ratingAverage: 4.8,
                totalReviews: 15
            });

            expect(tier).toBe("elite");
        });

        it("promotes an eligible artisan without identity verification", () => {
            const tier = calculateArtisanTier({
                totalJobsCompleted: 30,
                ratingAverage: 5,
                totalReviews: 30
            });

            expect(tier).toBe("elite");
        });

        it("does not promote an artisan whose rating is below the threshold for Expert", () => {
            const tier = calculateArtisanTier({
                totalJobsCompleted: 10,
                ratingAverage: 4.49,
                totalReviews: 10
            });

            expect(tier).toBe("developing_professional");
        });
    });

    describe("recalculateArtisanTier", () => {
        it("starts an artisan at Starter when there is no performance history", async () => {
            const profile = await recalculateArtisanTier({
                artisanUserId: artisan._id
            });

            expect(profile.tier).toBe("starter");
            expect(profile.totalJobsCompleted).toBe(0);
            expect(profile.totalReviews).toBe(0);
            expect(profile.ratingAverage).toBe(0);
        });

        it("promotes an eligible artisan to Developing Professional without identity approval", async () => {
            await createPerformance({
                jobs: 3,
                ratings: [4, 4]
            });

            const profile = await recalculateArtisanTier({
                artisanUserId: artisan._id
            });

            expect(profile.tier).toBe("developing_professional");
            expect(profile.totalJobsCompleted).toBe(3);
            expect(profile.totalReviews).toBe(2);
            expect(profile.ratingAverage).toBe(4);
        });

        it("promotes an eligible artisan to Professional", async () => {
            await createPerformance({
                jobs: 10,
                ratings: [4, 5, 4, 5, 5]
            });

            const profile = await recalculateArtisanTier({
                artisanUserId: artisan._id
            });

            expect(profile.tier).toBe("professional");
            expect(profile.totalJobsCompleted).toBe(10);
            expect(profile.totalReviews).toBe(5);
            expect(profile.ratingAverage).toBe(4.6);
        });

        it("promotes an eligible artisan to Elite Artisan", async () => {
            await createPerformance({
                jobs: 30,
                ratings: [
                    5, 5, 5, 5, 5,
                    5, 5, 5, 5, 5,
                    5, 5, 5, 5, 2
                ]
            });

            const profile = await recalculateArtisanTier({
                artisanUserId: artisan._id
            });

            expect(profile.tier).toBe("elite");
            expect(profile.totalJobsCompleted).toBe(30);
            expect(profile.totalReviews).toBe(15);
            expect(profile.ratingAverage).toBe(4.8);
        });

        it("calculates reputation from performance even when identity verification is rejected", async () => {
            await createPerformance({
                jobs: 3,
                ratings: [4, 4]
            });

            await recalculateArtisanTier({
                artisanUserId: artisan._id
            });

            await ArtisanVerification.create({
                artisan: artisan._id,
                status: "rejected",
                documentType: "nin",
                document: {
                    publicId: "private/test-document",
                    resourceType: "image",
                    format: "jpg",
                    mimeType: "image/jpeg",
                    size: 1024
                },
                submittedAt: new Date(),
                reviewedAt: new Date()
            });

            const profile = await recalculateArtisanTier({
                artisanUserId: artisan._id
            });

            expect(profile.tier).toBe("developing_professional");
            expect(profile.totalJobsCompleted).toBe(3);
            expect(profile.totalReviews).toBe(2);
        });

        it("corrects inaccurate cached profile counters using actual records", async () => {
            await createPerformance({
                jobs: 3,
                ratings: [4, 5]
            });

            artisanProfile.totalJobsCompleted = 99;
            artisanProfile.totalReviews = 99;
            artisanProfile.ratingAverage = 1;
            await artisanProfile.save();

            const profile = await recalculateArtisanTier({
                artisanUserId: artisan._id
            });

            expect(profile.totalJobsCompleted).toBe(3);
            expect(profile.totalReviews).toBe(2);
            expect(profile.ratingAverage).toBe(4.5);
            expect(profile.tier).toBe("developing_professional");
        });

        it("ignores jobs without verified payout evidence", async () => {
            await Job.create({
                customer: customer._id,
                title: "Unverified repair",
                description: "No verified payout",
                category: "electrician",
                location: "Lagos",
                status: "customer_confirmed",
                assignedArtisan: artisanProfile._id
            });

            const profile = await recalculateArtisanTier({
                artisanUserId: artisan._id
            });

            expect(profile.totalJobsCompleted).toBe(0);
        });

        it("ignores verified payout records when a job is only completed", async () => {
            await createVerifiedJob("completed");

            const profile = await recalculateArtisanTier({
                artisanUserId: artisan._id
            });

            expect(profile.totalJobsCompleted).toBe(0);
            expect(profile.tier).toBe("starter");
        });

        it("counts verified payout records when a job is paid", async () => {
            await createVerifiedJob("paid");

            const profile = await recalculateArtisanTier({
                artisanUserId: artisan._id
            });

            expect(profile.totalJobsCompleted).toBe(1);
        });

        it("returns null when the artisan has no profile", async () => {
            const anotherArtisan = await User.create({
                fullName: "No Profile Artisan",
                email: "no-profile@test.com",
                password: "password123",
                role: "artisan"
            });

            const profile = await recalculateArtisanTier({
                artisanUserId: anotherArtisan._id
            });

            expect(profile).toBeNull();
        });

        it("rejects a missing artisan user ID", async () => {
            await expect(
                recalculateArtisanTier({})
            ).rejects.toThrow("Artisan user ID is required");
        });
    });
});
