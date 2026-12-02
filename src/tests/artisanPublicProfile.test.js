
require("./setup");

const mongoose = require("mongoose");
const ArtisanVerification = require("../models/ArtisanVerification");
const User = require("../models/User");
const ArtisanProfile = require("../models/ArtisanProfile");
const ArtisanMedia = require("../models/ArtisanMedia");
const Job = require("../models/Job");
const Review = require("../models/Review");

const {
    getPublicArtisans,
    getPublicArtisanById
} = require("../services/artisanProfileService");

describe("Public Artisan Profile Service", () => {
    let artisan;
    let customer;
    let profile;

    const createUser = async ({
                                  fullName,
                                  email,
                                  role = "customer",
                                  isActive = true
                              }) => {
        return User.create({
            fullName,
            email,
            password: "password123",
            role,
            isActive
        });
    };

    const createArtisan = async ({
                                     fullName = "Public Test Artisan",
                                     email = "public-artisan@test.com",
                                     isPublic = true,
                                     isActive = true,
                                     skills = ["Electrical repairs"],
                                     serviceAreas = ["Ibadan"],
                                     ratingAverage = 0,
                                     totalJobsCompleted = 0
                                 } = {}) => {
        const user = await createUser({
            fullName,
            email,
            role: "artisan",
            isActive
        });

        const artisanProfile = await ArtisanProfile.create({
            user: user._id,
            skills,
            yearsOfExperience: 5,
            bio: "Experienced repair professional",
            serviceAreas,
            serviceRadiusKm: 15,
            location: {
                type: "Point",
                coordinates: [3.3792, 6.5244]
            },
            ratingAverage,
            totalJobsCompleted,
            isPublic
        });

        return {
            user,
            profile: artisanProfile
        };
    };

    const createVerifiedJob = async ({
                                         artisanProfile = profile,
                                         jobCustomer = customer
                                     } = {}) => {
        return Job.create({
            customer: jobCustomer._id,
            title: "Electrical repair",
            description: "Completed electrical repair",
            category: "electrician",
            location: "Ibadan",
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

    const createReview = async ({
                                    artisanUser = artisan,
                                    artisanProfile = profile,
                                    jobCustomer = customer,
                                    rating = 5
                                } = {}) => {
        const job = await createVerifiedJob({
            artisanProfile,
            jobCustomer
        });

        return Review.create({
            customer: jobCustomer._id,
            artisan: artisanUser._id,
            job: job._id,
            rating,
            comment: "Good quality work"
        });
    };

    const createVerification = async (
        status,
        artisanUser = artisan
    ) => {
        return ArtisanVerification.create({
            artisan: artisanUser._id,
            status,
            documentType: "nin",
            document: {
                publicId: "craftad/verification/test-document",
                resourceType: "image",
                format: "jpg",
                mimeType: "image/jpeg",
                size: 1024
            },
            submittedAt: new Date()
        });
    };

    beforeEach(async () => {
        artisan = await createUser({
            fullName: "Public Test Artisan",
            email: "public-artisan@test.com",
            role: "artisan"
        });

        customer = await createUser({
            fullName: "Test Customer",
            email: "customer@test.com"
        });

        profile = await ArtisanProfile.create({
            user: artisan._id,
            skills: ["Electrical repairs"],
            yearsOfExperience: 5,
            bio: "Experienced repair professional",
            serviceAreas: ["Ibadan"],
            serviceRadiusKm: 15,
            location: {
                type: "Point",
                coordinates: [3.3792, 6.5244]
            },
            isPublic: true
        });
    });

    describe("getPublicArtisans", () => {
        it("ranks established high-rated artisans above artisans with only one five-star review", async () => {
            // Artisan A: one five-star review.
            await createReview({ rating: 5 });

            // Artisan B: 40 reviews averaging 4.8.
            const establishedArtisan = await createArtisan({
                fullName: "Established Artisan",
                email: "established@test.com"
            });

            for (let index = 0; index < 40; index += 1) {
                const reviewCustomer = await createUser({
                    fullName: `Established Customer ${index}`,
                    email: `established-customer-${index}@test.com`
                });

                await createReview({
                    artisanUser: establishedArtisan.user,
                    artisanProfile: establishedArtisan.profile,
                    jobCustomer: reviewCustomer,
                    rating: index < 32 ? 5 : 4
                });
            }

            // Add lower-rated reviews to establish a marketplace prior of 4.2.
            const lowerRatedArtisan = await createArtisan({
                fullName: "Lower Rated Artisan",
                email: "lower-rated@test.com"
            });

            for (let index = 0; index < 10; index += 1) {
                const reviewCustomer = await createUser({
                    fullName: `Lower Rated Customer ${index}`,
                    email: `lower-rated-customer-${index}@test.com`
                });

                await createReview({
                    artisanUser: lowerRatedArtisan.user,
                    artisanProfile: lowerRatedArtisan.profile,
                    jobCustomer: reviewCustomer,
                    rating: 1
                });
            }

            const result = await getPublicArtisans();

            expect(result.artisans[0].displayName)
                .toBe("Established Artisan");

            expect(result.artisans[1].displayName)
                .toBe("Public Test Artisan");
        });



        it("returns actual ratings and review counts, not adjusted ranking scores", async () => {
            await createReview({ rating: 5 });

            const result = await getPublicArtisans();

            const publicArtisan = result.artisans.find(
                (item) => item.displayName === "Public Test Artisan"
            );

            expect(publicArtisan.ratingAverage).toBe(5);
            expect(publicArtisan.totalReviews).toBe(1);

            // Ranking calculations must remain private.
            expect(publicArtisan).not.toHaveProperty("rankingScore");
            expect(publicArtisan).not.toHaveProperty("adjustedRating");
        });
        it("uses verified completed jobs to break equal adjusted-rating ties", async () => {
            const secondArtisan = await createArtisan({
                fullName: "More Experienced Artisan",
                email: "more-experienced@test.com"
            });

            // Both artisans receive one five-star review.
            await createReview({ rating: 5 });

            const secondCustomer = await createUser({
                fullName: "Second Artisan Customer",
                email: "second-artisan-customer@test.com"
            });

            await createReview({
                artisanUser: secondArtisan.user,
                artisanProfile: secondArtisan.profile,
                jobCustomer: secondCustomer,
                rating: 5
            });

            // Give the second artisan two additional verified jobs.
            await createVerifiedJob({
                artisanProfile: secondArtisan.profile
            });

            await createVerifiedJob({
                artisanProfile: secondArtisan.profile
            });

            const result = await getPublicArtisans();

            expect(result.artisans[0].displayName)
                .toBe("More Experienced Artisan");

            expect(result.artisans[0].totalJobsCompleted).toBe(3);
            expect(result.artisans[1].totalJobsCompleted).toBe(1);
        });
        it("ranks artisans using actual ratings instead of stale cached profile metrics", async () => {
            // Existing artisan has poor cached metrics.
            profile.ratingAverage = 1;
            profile.totalReviews = 1;
            profile.totalJobsCompleted = 0;
            await profile.save();

            // Second artisan has misleadingly high cached metrics.
            const secondArtisan = await createArtisan({
                fullName: "Second Ranked Artisan",
                email: "second-ranked@test.com",
                ratingAverage: 5,
                totalJobsCompleted: 99
            });

            // Actual performance:
            // First artisan: two 5-star reviews.
            await createReview({ rating: 5 });

            const secondCustomer = await createUser({
                fullName: "Second Review Customer",
                email: "second-review-customer@test.com"
            });

            await createReview({
                jobCustomer: secondCustomer,
                rating: 5
            });

            // Second artisan: one 4-star review.
            const thirdCustomer = await createUser({
                fullName: "Third Review Customer",
                email: "third-review-customer@test.com"
            });

            await createReview({
                artisanUser: secondArtisan.user,
                artisanProfile: secondArtisan.profile,
                jobCustomer: thirdCustomer,
                rating: 4
            });

            const result = await getPublicArtisans();

            expect(result.artisans).toHaveLength(2);

            expect(result.artisans[0].displayName)
                .toBe("Public Test Artisan");

            expect(result.artisans[0].ratingAverage).toBe(5);

            expect(result.artisans[1].displayName)
                .toBe("Second Ranked Artisan");

            expect(result.artisans[1].ratingAverage).toBe(4);
        });


        it("gives newer artisans an initial discovery advantage that decreases as their track record grows", async () => {
            // New artisan: one verified job and one five-star review.
            await createReview({ rating: 5 });

            const growingArtisan = await createArtisan({
                fullName: "Growing Artisan",
                email: "growing-artisan@test.com"
            });

            // Growing artisan: five verified jobs and five five-star reviews.
            for (let index = 0; index < 5; index += 1) {
                const reviewCustomer = await createUser({
                    fullName: `Growing Customer ${index}`,
                    email: `growing-customer-${index}@test.com`
                });

                await createReview({
                    artisanUser: growingArtisan.user,
                    artisanProfile: growingArtisan.profile,
                    jobCustomer: reviewCustomer,
                    rating: 5
                });
            }

            const establishedArtisan = await createArtisan({
                fullName: "Established Track Record Artisan",
                email: "established-track-record@test.com"
            });

            // Established artisan: ten verified jobs and ten five-star reviews.
            for (let index = 0; index < 10; index += 1) {
                const reviewCustomer = await createUser({
                    fullName: `Established Track Record Customer ${index}`,
                    email: `established-track-record-${index}@test.com`
                });

                await createReview({
                    artisanUser: establishedArtisan.user,
                    artisanProfile: establishedArtisan.profile,
                    jobCustomer: reviewCustomer,
                    rating: 5
                });
            }

            const result = await getPublicArtisans();

            const rankedNames = result.artisans.map(
                (item) => item.displayName
            );

            // All three have the same actual rating.
            // The exposure advantage decreases as experience grows.
            expect(rankedNames.indexOf("Public Test Artisan"))
                .toBeLessThan(rankedNames.indexOf("Growing Artisan"));

            expect(rankedNames.indexOf("Growing Artisan"))
                .toBeLessThan(
                    rankedNames.indexOf("Established Track Record Artisan")
                );
        });

        it("gives approved identity verification a modest ranking advantage", async () => {
            const verifiedArtisan = await createArtisan({
                fullName: "Identity Verified Artisan",
                email: "identity-verified@test.com"
            });

            // Both artisans have identical performance.
            await createReview({ rating: 5 });

            const secondCustomer = await createUser({
                fullName: "Verified Artisan Customer",
                email: "verified-artisan-customer@test.com"
            });

            await createReview({
                artisanUser: verifiedArtisan.user,
                artisanProfile: verifiedArtisan.profile,
                jobCustomer: secondCustomer,
                rating: 5
            });

            await createVerification("approved", verifiedArtisan.user);

            const result = await getPublicArtisans();

            expect(result.artisans[0].displayName)
                .toBe("Identity Verified Artisan");

            expect(result.artisans[0].isIdentityVerified).toBe(true);

            const unverifiedArtisan = result.artisans.find(
                (item) => item.displayName === "Public Test Artisan"
            );

            expect(unverifiedArtisan.isIdentityVerified).toBe(false);
        });

        it("allows an unverified high-performing artisan to outrank a verified low-performing artisan", async () => {
            const lowPerformingArtisan = await createArtisan({
                fullName: "Verified Low Performer",
                email: "verified-low-performer@test.com"
            });

            // High-performing artisan: ten five-star reviews.
            for (let index = 0; index < 10; index += 1) {
                const reviewCustomer = await createUser({
                    fullName: `High Performer Customer ${index}`,
                    email: `high-performer-customer-${index}@test.com`
                });

                await createReview({
                    jobCustomer: reviewCustomer,
                    rating: 5
                });
            }

            // Verified low-performing artisan: ten one-star reviews.
            for (let index = 0; index < 10; index += 1) {
                const reviewCustomer = await createUser({
                    fullName: `Low Performer Customer ${index}`,
                    email: `low-performer-customer-${index}@test.com`
                });

                await createReview({
                    artisanUser: lowPerformingArtisan.user,
                    artisanProfile: lowPerformingArtisan.profile,
                    jobCustomer: reviewCustomer,
                    rating: 1
                });
            }

            await createVerification(
                "approved",
                lowPerformingArtisan.user
            );

            const result = await getPublicArtisans();

            // Identity verification must never outweigh actual performance.
            expect(result.artisans[0].displayName)
                .toBe("Public Test Artisan");

            expect(result.artisans[0].isIdentityVerified).toBe(false);

            const verifiedLowPerformer = result.artisans.find(
                (item) => item.displayName === "Verified Low Performer"
            );

            expect(verifiedLowPerformer.isIdentityVerified).toBe(true);
        });


        it("returns only active artisans who opted into public visibility", async () => {
            await createArtisan({
                fullName: "Private Artisan",
                email: "private@test.com",
                isPublic: false
            });

            await createArtisan({
                fullName: "Inactive Artisan",
                email: "inactive@test.com",
                isPublic: true,
                isActive: false
            });

            const result = await getPublicArtisans();

            expect(result.artisans).toHaveLength(1);
            expect(result.artisans[0].displayName)
                .toBe("Public Test Artisan");
        });

        it("calculates completed jobs from verified work records, not cached profile counters", async () => {
            profile.totalJobsCompleted = 99;
            await profile.save();

            await createVerifiedJob();
            await createVerifiedJob();

            await Job.create({
                customer: customer._id,
                title: "Unverified repair",
                description: "Not yet verified",
                category: "electrician",
                location: "Ibadan",
                status: "completed",
                assignedArtisan: profile._id
            });

            const result = await getPublicArtisans();

            expect(result.artisans[0].totalJobsCompleted).toBe(2);
        });

        it("calculates ratings from actual review records, not cached profile values", async () => {
            profile.ratingAverage = 1;
            profile.totalReviews = 99;
            await profile.save();

            await createReview({ rating: 5 });

            const secondCustomer = await createUser({
                fullName: "Second Customer",
                email: "second-customer@test.com"
            });

            await createReview({
                jobCustomer: secondCustomer,
                rating: 3
            });

            const result = await getPublicArtisans();

            expect(result.artisans[0].totalReviews).toBe(2);
            expect(result.artisans[0].ratingAverage).toBe(4);
        });

        it("does not expose private account or location fields", async () => {
            const result = await getPublicArtisans();

            const publicArtisan = result.artisans[0];

            expect(publicArtisan).toEqual(
                expect.objectContaining({
                    displayName: "Public Test Artisan",
                    skills: ["Electrical repairs"],
                    serviceAreas: ["Ibadan"]
                })
            );

            expect(publicArtisan).not.toHaveProperty("email");
            expect(publicArtisan).not.toHaveProperty("password");
            expect(publicArtisan).not.toHaveProperty("fcmTokens");
            expect(publicArtisan).not.toHaveProperty("location");
            expect(publicArtisan).not.toHaveProperty("coordinates");
            expect(publicArtisan).not.toHaveProperty("phone");
        });

        it("marks only artisans with approved identity verification as verified", async () => {
            await createVerification("approved");

            const pendingArtisan = await createArtisan({
                fullName: "Pending Verification Artisan",
                email: "pending-verification@test.com"
            });

            await ArtisanVerification.create({
                artisan: pendingArtisan.user._id,
                status: "pending",
                documentType: "nin",
                document: {
                    publicId: "craftad/verification/pending-document",
                    resourceType: "image",
                    format: "jpg",
                    mimeType: "image/jpeg",
                    size: 1024
                },
                submittedAt: new Date()
            });

            const result = await getPublicArtisans();

            const approved = result.artisans.find(
                (item) => item.displayName === "Public Test Artisan"
            );

            const pending = result.artisans.find(
                (item) => item.displayName === "Pending Verification Artisan"
            );

            expect(approved.isIdentityVerified).toBe(true);
            expect(pending.isIdentityVerified).toBe(false);
        });

        it("defaults identity verification to false when no verification record exists", async () => {
            const result = await getPublicArtisans();

            expect(result.artisans[0].isIdentityVerified).toBe(false);
        });

        it("supports skill and service-area filtering", async () => {
            await createArtisan({
                fullName: "Plumbing Artisan",
                email: "plumber@test.com",
                skills: ["Plumbing"],
                serviceAreas: ["Lagos"]
            });

            const result = await getPublicArtisans({
                skill: "plumbing",
                area: "lagos"
            });

            expect(result.artisans).toHaveLength(1);
            expect(result.artisans[0].displayName)
                .toBe("Plumbing Artisan");
        });

        it("supports pagination and reports the correct totals", async () => {
            await createArtisan({
                fullName: "Second Artisan",
                email: "second-artisan@test.com"
            });

            await createArtisan({
                fullName: "Third Artisan",
                email: "third-artisan@test.com"
            });

            const firstPage = await getPublicArtisans({
                page: 1,
                limit: 2
            });

            const secondPage = await getPublicArtisans({
                page: 2,
                limit: 2
            });

            expect(firstPage.artisans).toHaveLength(2);
            expect(firstPage.pagination.total).toBe(3);
            expect(firstPage.pagination.totalPages).toBe(2);

            expect(secondPage.artisans).toHaveLength(1);
            expect(secondPage.pagination.page).toBe(2);
        });

        it("limits portfolio previews to three images per artisan", async () => {
            for (let index = 0; index < 5; index += 1) {
                await ArtisanMedia.create({
                    artisan: artisan._id,
                    publicId: `portfolio/image-${index}`,
                    url: `https://example.com/image-${index}.jpg`,
                    resourceType: "image",
                    format: "jpg",
                    mimeType: "image/jpeg",
                    size: 1024,
                    caption: `Portfolio image ${index}`,
                    position: index
                });
            }

            const result = await getPublicArtisans();

            expect(result.artisans[0].portfolio).toHaveLength(3);
        });
    });

    describe("getPublicArtisanById", () => {
        it("returns true for an approved identity verification", async () => {
            await createVerification("approved");

            const result = await getPublicArtisanById(
                artisan._id.toString()
            );

            expect(result.isIdentityVerified).toBe(true);
        });

        it("returns false for pending, rejected, or missing identity verification", async () => {
            const pending = await createVerification("pending");

            let result = await getPublicArtisanById(
                artisan._id.toString()
            );

            expect(result.isIdentityVerified).toBe(false);

            pending.status = "rejected";
            await pending.save();

            result = await getPublicArtisanById(
                artisan._id.toString()
            );

            expect(result.isIdentityVerified).toBe(false);
        });

        it("does not expose private identity verification document information", async () => {
            await createVerification("approved");

            const result = await getPublicArtisanById(
                artisan._id.toString()
            );

            expect(result.isIdentityVerified).toBe(true);
            expect(result).not.toHaveProperty("document");
            expect(result).not.toHaveProperty("documentType");
            expect(result).not.toHaveProperty("rejectionReason");
            expect(result).not.toHaveProperty("reviewedBy");
            expect(JSON.stringify(result)).not.toContain("publicId");
        });
        it("returns a public artisan profile with reviews and portfolio", async () => {
            await createReview({ rating: 5 });

            await ArtisanMedia.create({
                artisan: artisan._id,
                publicId: "portfolio/detail-image",
                url: "https://example.com/detail-image.jpg",
                resourceType: "image",
                format: "jpg",
                mimeType: "image/jpeg",
                size: 1024,
                caption: "Electrical installation",
                position: 0
            });

            const result = await getPublicArtisanById(
                artisan._id.toString()
            );

            expect(result.displayName).toBe("Public Test Artisan");
            expect(result.totalJobsCompleted).toBe(1);
            expect(result.totalReviews).toBe(1);
            expect(result.reviews).toHaveLength(1);
            expect(result.reviews[0].reviewer).toBe("Customer");
            expect(result.portfolio).toHaveLength(1);
        });
        it("exposes the cover photo URL without exposing its Cloudinary public ID", async () => {
            profile.coverPhoto = {
                publicId: "craftad/artisan-cover-photos/public-test-cover",
                url: "https://example.com/artisan-cover.jpg"
            };

            await profile.save();

            const result = await getPublicArtisanById(
                artisan._id.toString()
            );

            expect(result.coverPhoto).toEqual({
                url: "https://example.com/artisan-cover.jpg"
            });

            expect(result.coverPhoto).not.toHaveProperty("publicId");
            expect(JSON.stringify(result))
                .not.toContain("craftad/artisan-cover-photos");
        });

        it("does not return a profile when the artisan has disabled public visibility", async () => {
            profile.isPublic = false;
            await profile.save();

            const result = await getPublicArtisanById(
                artisan._id.toString()
            );

            expect(result).toBeNull();
        });

        it("does not return profiles belonging to inactive artisans", async () => {
            await User.updateOne(
                { _id: artisan._id },
                { $set: { isActive: false } }
            );

            const result = await getPublicArtisanById(
                artisan._id.toString()
            );

            expect(result).toBeNull();
        });

        it("rejects invalid artisan IDs without querying a profile", async () => {
            const result = await getPublicArtisanById("invalid-id");

            expect(result).toBeNull();
        });

        it("does not expose reviewer identity or private artisan fields", async () => {
            await createReview();

            const result = await getPublicArtisanById(
                artisan._id.toString()
            );

            expect(result).not.toHaveProperty("email");
            expect(result).not.toHaveProperty("password");
            expect(result).not.toHaveProperty("location");
            expect(result).not.toHaveProperty("fcmTokens");

            expect(result.reviews[0]).not.toHaveProperty("customer");
            expect(result.reviews[0]).not.toHaveProperty("artisan");
            expect(result.reviews[0]).not.toHaveProperty("job");
        });
    });
});
