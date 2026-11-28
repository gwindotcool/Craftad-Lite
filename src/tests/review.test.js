require("./setup");
const mongoose = require("mongoose");
process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";

const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../../app");

const User = require("../models/User");
const Job = require("../models/Job");
const ArtisanProfile = require("../models/ArtisanProfile");
const Review = require("../models/Review");

const generateToken = (id, role) =>
    jwt.sign(
        { id, userId: id, _id: id, role },
        process.env.JWT_SECRET
    );

describe("Review API Integration Tests", () => {
    let customer;
    let anotherCustomer;
    let artisan;
    let customerToken;
    let artisanToken;
    let artisanProfile;
    let job;

    const createJob = async (overrides = {}) => {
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
            },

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

        anotherCustomer = await User.create({
            fullName: "Another Customer",
            email: "another@test.com",
            password: "password123",
            role: "customer"
        });

        artisan = await User.create({
            fullName: "Test Artisan",
            email: "artisan@test.com",
            password: "password123",
            role: "artisan"
        });

        customerToken = generateToken(customer._id, "customer");
        artisanToken = generateToken(artisan._id, "artisan");

        artisanProfile = await ArtisanProfile.create({
            user: artisan._id,
            skills: ["electrical repairs"],
            yearsOfExperience: 5,
            location: {
                type: "Point",
                coordinates: [3.3792, 6.5244]
            },
            ratingAverage: 4,
            totalReviews: 2
        });

        job = await createJob();
    });

    describe("Successful review creation", () => {
        it("should create a review and update the artisan's rating", async () => {

            // Create two existing reviews so the service can calculate
            // the artisan's real rating from Review documents.
            await Review.create([
                {
                    customer: customer._id,
                    artisan: artisan._id,
                    job: new mongoose.Types.ObjectId(),
                    rating: 4,
                    comment: "Good work"
                },
                {
                    customer: anotherCustomer._id,
                    artisan: artisan._id,
                    job: new mongoose.Types.ObjectId(),
                    rating: 4,
                    comment: "Very good work"
                }
            ]);

            const res = await request(app)
                .post(`/api/reviews/${job._id}`)
                .set("Authorization", `Bearer ${customerToken}`)
                .send({
                    rating: 5,
                    comment: "Excellent work. Very professional."
                });

            expect(res.statusCode).toBe(201);
            expect(res.body.success).toBe(true);
            expect(res.body.review.rating).toBe(5);
            expect(res.body.review.comment).toBe(
                "Excellent work. Very professional."
            );
            expect(res.body.review.customer.toString()).toBe(
                customer._id.toString()
            );
            expect(res.body.review.artisan.toString()).toBe(
                artisan._id.toString()
            );
            expect(res.body.review.job.toString()).toBe(
                job._id.toString()
            );

            const savedReview = await Review.findOne({ job: job._id });

            expect(savedReview).not.toBeNull();
            expect(savedReview.rating).toBe(5);

            const updatedProfile = await ArtisanProfile.findById(
                artisanProfile._id
            );

            expect(updatedProfile.totalReviews).toBe(3);
            expect(updatedProfile.ratingAverage).toBe(4.33);
        });

        it("should allow a review without an optional comment", async () => {
            const res = await request(app)
                .post(`/api/reviews/${job._id}`)
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ rating: 4 });

            expect(res.statusCode).toBe(201);
            expect(res.body.success).toBe(true);
            expect(res.body.review.rating).toBe(4);
        });
    });

    describe("Rating validation", () => {
        it("should reject a missing rating", async () => {
            const res = await request(app)
                .post(`/api/reviews/${job._id}`)
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ comment: "Good work" });

            expect(res.statusCode).toBe(400);
            expect(res.body.message).toBe("Rating is required");
        });

        it.each([0, -1, 6, 10])(
            "should reject an out-of-range rating: %s",
            async (rating) => {
                const res = await request(app)
                    .post(`/api/reviews/${job._id}`)
                    .set("Authorization", `Bearer ${customerToken}`)
                    .send({ rating });

                expect(res.statusCode).toBe(400);
                expect(res.body.success).toBe(false);
            }
        );

        it("should reject a fractional rating", async () => {
            const res = await request(app)
                .post(`/api/reviews/${job._id}`)
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ rating: 4.5 });

            expect(res.statusCode).toBe(400);
        });
    });

    describe("Job and ownership validation", () => {
        it("should return 404 when the job does not exist", async () => {
            const missingJobId = "68c523456789abcdef123456";

            const res = await request(app)
                .post(`/api/reviews/${missingJobId}`)
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ rating: 5 });

            expect(res.statusCode).toBe(404);
            expect(res.body.message).toBe("Job not found");
        });

        it("should reject a malformed job ID with 400", async () => {
            const res = await request(app)
                .post("/api/reviews/not-a-valid-object-id")
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ rating: 5 });

            expect(res.statusCode).toBe(400);
        });

        it("should prevent a customer from reviewing another customer's job", async () => {
            const res = await request(app)
                .post(`/api/reviews/${job._id}`)
                .set("Authorization", `Bearer ${generateToken(anotherCustomer._id, "customer")}`)
                .send({ rating: 5 });

            expect(res.statusCode).toBe(403);
            expect(res.body.message).toBe(
                "You are not allowed to review this job"
            );
        });

        it.each(["open", "assigned", "in_progress", "completed"])(
            "should reject a job with status %s",
            async (status) => {
                const unconfirmedJob = await createJob({ status });

                const res = await request(app)
                    .post(`/api/reviews/${unconfirmedJob._id}`)
                    .set("Authorization", `Bearer ${customerToken}`)
                    .send({ rating: 5 });

                expect(res.statusCode).toBe(400);
                expect(res.body.message).toBe(
                    "Job must be confirmed before leaving a review"
                );
            }
        );

        it("should reject a job without an assigned artisan", async () => {
            const unassignedJob = await createJob({
                assignedArtisan: null
            });

            const res = await request(app)
                .post(`/api/reviews/${unassignedJob._id}`)
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ rating: 5 });

            expect(res.statusCode).toBe(400);
            expect(res.body.message).toBe(
                "No artisan was assigned to this job"
            );
        });

        it("should return 404 when the assigned artisan profile is missing", async () => {
            const jobWithMissingProfile = await createJob({
                assignedArtisan: "68c523456789abcdef123456"
            });

            const res = await request(app)
                .post(`/api/reviews/${jobWithMissingProfile._id}`)
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ rating: 5 });

            expect(res.statusCode).toBe(404);
            expect(res.body.message).toBe(
                "Assigned artisan profile not found"
            );
        });
        it("should reject a review when the job has no verified payout", async () => {
            const unverifiedJob = await createJob({
                verifiedWork: {
                    isVerified: false,
                    escrow: null,
                    payoutTransaction: null
                }
            });

            const res = await request(app)
                .post(`/api/reviews/${unverifiedJob._id}`)
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ rating: 5 });

            expect(res.statusCode).toBe(400);

            expect(res.body.message).toBe(
                "This job must have a verified payout before leaving a review"
            );
        });
    });

    describe("Duplicate review protection", () => {
        it("should prevent a customer from reviewing the same job twice", async () => {
            await Review.create({
                customer: customer._id,
                artisan: artisan._id,
                job: job._id,
                rating: 4,
                comment: "Already reviewed"
            });

            const res = await request(app)
                .post(`/api/reviews/${job._id}`)
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ rating: 5 });

            expect(res.statusCode).toBe(400);
            expect(res.body.message).toBe(
                "You have already reviewed this job"
            );
        });
    });

    describe("Authentication and authorization", () => {
        it("should reject requests without an authentication token", async () => {
            const res = await request(app)
                .post(`/api/reviews/${job._id}`)
                .send({ rating: 5 });

            expect(res.statusCode).toBe(401);
        });

        it("should reject artisans attempting to submit customer reviews", async () => {
            const res = await request(app)
                .post(`/api/reviews/${job._id}`)
                .set("Authorization", `Bearer ${artisanToken}`)
                .send({ rating: 5 });

            expect(res.statusCode).toBe(403);
        });
    });
});
