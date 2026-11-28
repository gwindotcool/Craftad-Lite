
require("./setup.js");

process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";

const request = require("supertest");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const app = require("../../app");

const User = require("../models/User");
const Job = require("../models/Job");
const ArtisanProfile = require("../models/ArtisanProfile");
const Wallet = require("../models/Wallet");
const PlatformWallet = require("../models/PlatformWallet");
const Escrow = require("../models/Escrow");
const Transaction = require("../models/Transaction");
const Review = require("../models/Review");
const ArtisanVerification = require("../models/ArtisanVerification");

const ESCROW_AMOUNT = 20000;
const PLATFORM_FEE = 1000;
const ARTISAN_PAYOUT = 19000;

const generateToken = (user) =>
    jwt.sign(
        {
            id: user._id,
            _id: user._id,
            userId: user._id,
            role: user.role
        },
        process.env.JWT_SECRET
    );

describe("Customer job confirmation and verified work", () => {
    let customer;
    let anotherCustomer;
    let artisan;
    let artisanProfile;

    let customerToken;
    let anotherCustomerToken;
    let artisanToken;

    let job;
    let escrow;
    let artisanWallet;

    beforeEach(async () => {
        customer = await User.create({
            fullName: "Confirmation Customer",
            email: "confirmation-customer@test.com",
            password: "password123",
            role: "customer"
        });

        anotherCustomer = await User.create({
            fullName: "Another Customer",
            email: "another-customer@test.com",
            password: "password123",
            role: "customer"
        });

        artisan = await User.create({
            fullName: "Confirmation Artisan",
            email: "confirmation-artisan@test.com",
            password: "password123",
            role: "artisan"
        });

        customerToken = generateToken(customer);
        anotherCustomerToken = generateToken(anotherCustomer);
        artisanToken = generateToken(artisan);

        artisanProfile = await ArtisanProfile.create({
            user: artisan._id,
            skills: ["Plumbing"],
            yearsOfExperience: 3,
            bio: "Test artisan",
            serviceAreas: ["Lagos"],
            location: {
                type: "Point",
                coordinates: [3.3792, 6.5244]
            }
        });

        job = await Job.create({
            customer: customer._id,
            title: "Repair leaking kitchen pipe",
            description: "Completed plumbing repair",
            category: "plumber",
            budget: ESCROW_AMOUNT,
            agreedPrice: ESCROW_AMOUNT,
            location: "Lagos",
            status: "completed",
            assignedArtisan: artisanProfile._id
        });

        escrow = await Escrow.create({
            client: customer._id,
            artisan: artisan._id,
            job: job._id,
            amount: ESCROW_AMOUNT,
            reference: `ESC-${new mongoose.Types.ObjectId()}`,
            paymentStatus: "paid",
            escrowStatus: "HELD"
        });

        artisanWallet = await Wallet.create({
            user: artisan._id,
            balance: 0,
            currency: "NGN"
        });

        await PlatformWallet.create({
            key: "main",
            balance: 0,
            escrowBalance: ESCROW_AMOUNT,
            totalFees: 0
        });
    });

    describe("PATCH /api/job/:jobId/confirm", () => {
        it("promotes an eligible artisan when escrow release records their third verified job", async () => {
            // Give the artisan two previously verified jobs.
            const previousJobs = await Job.create([
                {
                    customer: customer._id,
                    title: "Previous plumbing job 1",
                    description: "Completed plumbing work",
                    category: "plumber",
                    budget: 10000,
                    location: "Lagos",
                    status: "customer_confirmed",
                    assignedArtisan: artisanProfile._id,
                    verifiedWork: {
                        isVerified: true,
                        verifiedAt: new Date(),
                        escrow: new mongoose.Types.ObjectId(),
                        payoutTransaction: new mongoose.Types.ObjectId()
                    }
                },
                {
                    customer: customer._id,
                    title: "Previous plumbing job 2",
                    description: "Completed plumbing work",
                    category: "plumber",
                    budget: 10000,
                    location: "Lagos",
                    status: "customer_confirmed",
                    assignedArtisan: artisanProfile._id,
                    verifiedWork: {
                        isVerified: true,
                        verifiedAt: new Date(),
                        escrow: new mongoose.Types.ObjectId(),
                        payoutTransaction: new mongoose.Types.ObjectId()
                    }
                }
            ]);

            // Give the artisan two qualifying reviews.
            await Review.create([
                {
                    customer: customer._id,
                    artisan: artisan._id,
                    job: previousJobs[0]._id,
                    rating: 4,
                    comment: "Good plumbing work"
                },
                {
                    customer: customer._id,
                    artisan: artisan._id,
                    job: previousJobs[1]._id,
                    rating: 4,
                    comment: "Good service"
                }
            ]);

            // Identity verification must be approved before promotion.
            await ArtisanVerification.create({
                artisan: artisan._id,
                status: "approved",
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

            // Confirm the third job and release its escrow.
            const response = await request(app)
                .patch(`/api/job/${job._id}/confirm`)
                .set("Authorization", `Bearer ${customerToken}`);

            expect(response.status).toBe(200);

            const updatedProfile = await ArtisanProfile.findById(
                artisanProfile._id
            );

            expect(updatedProfile.totalJobsCompleted).toBe(3);
            expect(updatedProfile.totalReviews).toBe(2);
            expect(updatedProfile.ratingAverage).toBe(4);
            expect(updatedProfile.tier).toBe("developing_professional");
        });
        it("releases escrow, pays the artisan, collects the fee, and records verified work", async () => {
            const response = await request(app)
                .patch(`/api/job/${job._id}/confirm`)
                .set("Authorization", `Bearer ${customerToken}`);


            expect(response.status).toBe(200);

            expect(response.body.success).toBe(true);

            expect(response.body.data).toMatchObject({
                totalEscrowReleased: ESCROW_AMOUNT,
                artisanReceived: ARTISAN_PAYOUT,
                platformFee: PLATFORM_FEE
            });

            const [
                updatedJob,
                updatedEscrow,
                updatedArtisanWallet,
                updatedPlatformWallet,
                updatedArtisanProfile,
                payoutTransaction,
                feeTransaction
            ] = await Promise.all([
                Job.findById(job._id),
                Escrow.findById(escrow._id),
                Wallet.findById(artisanWallet._id),
                PlatformWallet.findOne({ key: "main" }),
                ArtisanProfile.findById(artisanProfile._id),
                Transaction.findOne({
                    job: job._id,
                    type: "job_payment_release"
                }),
                Transaction.findOne({
                    job: job._id,
                    type: "platform_fee"
                })
            ]);

            // Job state
            expect(updatedJob.status).toBe("customer_confirmed");
            expect(updatedJob.verifiedWork.isVerified).toBe(true);
            expect(updatedJob.verifiedWork.verifiedAt).toBeInstanceOf(Date);
            expect(updatedJob.verifiedWork.escrow.toString())
                .toBe(escrow._id.toString());
            expect(updatedJob.verifiedWork.payoutTransaction.toString())
                .toBe(payoutTransaction._id.toString());

            // Escrow state
            expect(updatedEscrow.escrowStatus).toBe("RELEASED");
            expect(updatedEscrow.paymentStatus).toBe("paid");
            expect(updatedEscrow.platformFee).toBe(PLATFORM_FEE);

            // Artisan wallet
            expect(updatedArtisanWallet.balance).toBe(ARTISAN_PAYOUT);

            // Platform wallet
            expect(updatedPlatformWallet.escrowBalance).toBe(0);
            expect(updatedPlatformWallet.balance).toBe(PLATFORM_FEE);
            expect(updatedPlatformWallet.totalFees).toBe(PLATFORM_FEE);

            // Verified work counter
            expect(updatedArtisanProfile.totalJobsCompleted).toBe(1);

            // Financial ledger
            expect(payoutTransaction).not.toBeNull();
            expect(payoutTransaction.user.toString())
                .toBe(artisan._id.toString());
            expect(payoutTransaction.amount).toBe(ARTISAN_PAYOUT);
            expect(payoutTransaction.status).toBe("successful");

            expect(feeTransaction).not.toBeNull();
            expect(feeTransaction.user).toBeUndefined();
            expect(feeTransaction.amount).toBe(PLATFORM_FEE);
            expect(feeTransaction.status).toBe("successful");

            expect(await Transaction.countDocuments({
                job: job._id
            })).toBe(2);
        });

        it("does not allow another customer to confirm the job", async () => {
            const response = await request(app)
                .patch(`/api/job/${job._id}/confirm`)
                .set("Authorization", `Bearer ${anotherCustomerToken}`);

            expect(response.status).toBe(400);
            expect(response.body.success).toBe(false);

            const [
                updatedJob,
                updatedEscrow,
                updatedWallet,
                updatedPlatformWallet,
                updatedProfile
            ] = await Promise.all([
                Job.findById(job._id),
                Escrow.findById(escrow._id),
                Wallet.findById(artisanWallet._id),
                PlatformWallet.findOne({ key: "main" }),
                ArtisanProfile.findById(artisanProfile._id)
            ]);

            expect(updatedJob.status).toBe("completed");
            expect(updatedJob.verifiedWork.isVerified).toBe(false);
            expect(updatedEscrow.escrowStatus).toBe("HELD");
            expect(updatedWallet.balance).toBe(0);
            expect(updatedPlatformWallet.escrowBalance).toBe(ESCROW_AMOUNT);
            expect(updatedProfile.totalJobsCompleted).toBe(0);
            expect(await Transaction.countDocuments({ job: job._id })).toBe(0);
        });

        it("does not allow an artisan to confirm a customer job", async () => {
            const response = await request(app)
                .patch(`/api/job/${job._id}/confirm`)
                .set("Authorization", `Bearer ${artisanToken}`);

            expect(response.status).toBe(403);
            expect(await Transaction.countDocuments({ job: job._id })).toBe(0);
        });

        it("rejects unauthenticated confirmation requests", async () => {
            const response = await request(app)
                .patch(`/api/job/${job._id}/confirm`);

            expect(response.status).toBe(401);
            expect(await Transaction.countDocuments({ job: job._id })).toBe(0);
        });

        it("does not release escrow if the job has not been marked completed", async () => {
            job.status = "in_progress";
            await job.save();

            const response = await request(app)
                .patch(`/api/job/${job._id}/confirm`)
                .set("Authorization", `Bearer ${customerToken}`);

            expect(response.status).toBe(400);

            const [
                updatedJob,
                updatedEscrow,
                updatedWallet,
                updatedPlatformWallet,
                updatedProfile
            ] = await Promise.all([
                Job.findById(job._id),
                Escrow.findById(escrow._id),
                Wallet.findById(artisanWallet._id),
                PlatformWallet.findOne({ key: "main" }),
                ArtisanProfile.findById(artisanProfile._id)
            ]);

            expect(updatedJob.status).toBe("in_progress");
            expect(updatedJob.verifiedWork.isVerified).toBe(false);
            expect(updatedEscrow.escrowStatus).toBe("HELD");
            expect(updatedWallet.balance).toBe(0);
            expect(updatedPlatformWallet.escrowBalance).toBe(ESCROW_AMOUNT);
            expect(updatedProfile.totalJobsCompleted).toBe(0);
            expect(await Transaction.countDocuments({ job: job._id })).toBe(0);
        });

        it("rolls back all financial and job updates if the artisan wallet is missing", async () => {
            await Wallet.deleteOne({ _id: artisanWallet._id });

            const response = await request(app)
                .patch(`/api/job/${job._id}/confirm`)
                .set("Authorization", `Bearer ${customerToken}`);

            expect(response.status).toBe(400);
            expect(response.body.success).toBe(false);

            const [
                updatedJob,
                updatedEscrow,
                updatedPlatformWallet,
                updatedProfile
            ] = await Promise.all([
                Job.findById(job._id),
                Escrow.findById(escrow._id),
                PlatformWallet.findOne({ key: "main" }),
                ArtisanProfile.findById(artisanProfile._id)
            ]);

            // The transaction must restore every earlier write.
            expect(updatedJob.status).toBe("completed");
            expect(updatedJob.verifiedWork.isVerified).toBe(false);
            expect(updatedEscrow.escrowStatus).toBe("HELD");
            expect(updatedEscrow.platformFee).toBe(250);
            expect(updatedPlatformWallet.escrowBalance).toBe(ESCROW_AMOUNT);
            expect(updatedPlatformWallet.balance).toBe(0);
            expect(updatedPlatformWallet.totalFees).toBe(0);
            expect(updatedProfile.totalJobsCompleted).toBe(0);
            expect(await Transaction.countDocuments({ job: job._id })).toBe(0);
        });

        it("does not pay or count the same job twice", async () => {
            const firstResponse = await request(app)
                .patch(`/api/job/${job._id}/confirm`)
                .set("Authorization", `Bearer ${customerToken}`);

            expect(firstResponse.status).toBe(200);

            const secondResponse = await request(app)
                .patch(`/api/job/${job._id}/confirm`)
                .set("Authorization", `Bearer ${customerToken}`);

            expect(secondResponse.status).toBe(400);

            const [
                updatedWallet,
                updatedPlatformWallet,
                updatedProfile
            ] = await Promise.all([
                Wallet.findById(artisanWallet._id),
                PlatformWallet.findOne({ key: "main" }),
                ArtisanProfile.findById(artisanProfile._id)
            ]);

            expect(updatedWallet.balance).toBe(ARTISAN_PAYOUT);
            expect(updatedPlatformWallet.escrowBalance).toBe(0);
            expect(updatedPlatformWallet.balance).toBe(PLATFORM_FEE);
            expect(updatedProfile.totalJobsCompleted).toBe(1);
            expect(await Transaction.countDocuments({ job: job._id })).toBe(2);
        });
        it("prevents two concurrent customer confirmations from paying the same job twice", async () => {
            const requests = await Promise.all([
                request(app)
                    .patch(`/api/job/${job._id}/confirm`)
                    .set("Authorization", `Bearer ${customerToken}`),

                request(app)
                    .patch(`/api/job/${job._id}/confirm`)
                    .set("Authorization", `Bearer ${customerToken}`)
            ]);

            // Exactly one confirmation must succeed.
            const successfulRequests = requests.filter(
                (response) => response.status === 200
            );

            expect(successfulRequests).toHaveLength(1);

            // Read the final financial and job records.
            const [
                updatedJob,
                updatedEscrow,
                updatedWallet,
                updatedPlatformWallet,
                updatedProfile,
                transactions
            ] = await Promise.all([
                Job.findById(job._id),
                Escrow.findById(escrow._id),
                Wallet.findById(artisanWallet._id),
                PlatformWallet.findOne({ key: "main" }),
                ArtisanProfile.findById(artisanProfile._id),
                Transaction.find({ job: job._id })
            ]);

            // Job and escrow must reach their final states exactly once.
            expect(updatedJob.status).toBe("customer_confirmed");
            expect(updatedJob.verifiedWork.isVerified).toBe(true);
            expect(updatedEscrow.escrowStatus).toBe("RELEASED");

            // Artisan receives one payout only.
            expect(updatedWallet.balance).toBe(ARTISAN_PAYOUT);

            // Platform receives one fee only.
            expect(updatedPlatformWallet.escrowBalance).toBe(0);
            expect(updatedPlatformWallet.balance).toBe(PLATFORM_FEE);
            expect(updatedPlatformWallet.totalFees).toBe(PLATFORM_FEE);

            // Verified work is counted once.
            expect(updatedProfile.totalJobsCompleted).toBe(1);

            // Exactly one payout and one fee transaction exist.
            expect(transactions).toHaveLength(2);

            expect(
                transactions.filter((transaction) =>
                    transaction.type === "job_payment_release"
                )
            ).toHaveLength(1);

            expect(
                transactions.filter((transaction) =>
                    transaction.type === "platform_fee"
                )
            ).toHaveLength(1);
        });
    });
});
