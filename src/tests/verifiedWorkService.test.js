
require("./setup");

const mongoose = require("mongoose");

const User = require("../models/User");
const Job = require("../models/Job");
const Escrow = require("../models/Escrow");
const Transaction = require("../models/Transaction");
const ArtisanProfile = require("../models/ArtisanProfile");

const {
    markJobAsVerifiedWork,
    calculatePlatformFee
} = require("../services/verifiedWorkService");

describe("Verified Work Service", () => {
    let artisan;
    let customer;
    let artisanProfile;
    let job;
    let escrow;
    let payoutTransaction;

    const ESCROW_AMOUNT = 20000;
    const PLATFORM_FEE = 1000;
    const ARTISAN_PAYOUT = 19000;

    beforeEach(async () => {
        customer = await User.create({
            fullName: "Test Customer",
            email: "verified-customer@test.com",
            password: "password123",
            role: "customer"
        });

        artisan = await User.create({
            fullName: "Test Artisan",
            email: "verified-artisan@test.com",
            password: "password123",
            role: "artisan"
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

        job = await Job.create({
            customer: customer._id,
            title: "Electrical repair",
            description: "Repair damaged electrical wiring",
            category: "electrician",
            location: "Lagos",
            status: "customer_confirmed",
            assignedArtisan: artisanProfile._id
        });

        escrow = await Escrow.create({
            client: customer._id,
            artisan: artisan._id,
            job: job._id,
            amount: ESCROW_AMOUNT,
            platformFee: PLATFORM_FEE,
            reference: "TEST-ESCROW-001",
            paymentStatus: "paid",
            escrowStatus: "RELEASED"
        });

        payoutTransaction = await Transaction.create({
            user: artisan._id,
            job: job._id,
            amount: ARTISAN_PAYOUT,
            type: "job_payment_release",
            status: "successful",
            reference: "TEST-PAYOUT-001",
            description: "Test artisan payout"
        });
    });

    const startTransaction = async () => {
        const session = await mongoose.startSession();
        session.startTransaction();

        return session;
    };

    const verifyWork = async (session, overrides = {}) => {
        return markJobAsVerifiedWork({
            job,
            escrow,
            artisanProfile,
            payoutTransaction,
            session,
            ...overrides
        });
    };

    const expectVerificationFailure = async ({
                                                 session,
                                                 expectedMessage,
                                                 overrides = {},
                                                 expectedVerified = false
                                             }) => {
        try {
            await expect(
                verifyWork(session, overrides)
            ).rejects.toThrow(expectedMessage);
        } finally {
            if (session.inTransaction()) {
                await session.abortTransaction();
            }
            await session.endSession();
        }

        const unchangedJob = await Job.findById(job._id);

        expect(unchangedJob.verifiedWork.isVerified).toBe(expectedVerified);

        if (!expectedVerified) {
            expect(unchangedJob.verifiedWork.escrow).toBeNull();
            expect(unchangedJob.verifiedWork.payoutTransaction).toBeNull();
        }
    };
    describe("calculatePlatformFee", () => {
        it("calculates the platform fee as 5 percent", () => {
            expect(calculatePlatformFee(20000)).toBe(1000);
        });

        it("rounds the platform fee to two decimal places", () => {
            expect(calculatePlatformFee(5001)).toBe(250.05);
        });
    });

    describe("markJobAsVerifiedWork", () => {
        it("records valid verified work and recalculates artisan metrics", async () => {
            const session = await startTransaction();

            try {
                const updatedProfile = await verifyWork(session);

                expect(updatedProfile).not.toBeNull();
                expect(updatedProfile.totalJobsCompleted).toBe(1);

                await session.commitTransaction();

                const verifiedJob = await Job.findById(job._id);
                const persistedProfile = await ArtisanProfile.findById(
                    artisanProfile._id
                );

                expect(verifiedJob.verifiedWork.isVerified).toBe(true);
                expect(verifiedJob.verifiedWork.verifiedAt).toBeInstanceOf(Date);

                expect(
                    verifiedJob.verifiedWork.escrow.toString()
                ).toBe(escrow._id.toString());

                expect(
                    verifiedJob.verifiedWork.payoutTransaction.toString()
                ).toBe(payoutTransaction._id.toString());

                expect(persistedProfile.totalJobsCompleted).toBe(1);
            } finally {
                if (session.inTransaction()) {
                    await session.abortTransaction();
                }

                await session.endSession();
            }
        });

        it("rejects verification outside an active transaction", async () => {
            await expect(
                markJobAsVerifiedWork({
                    job,
                    escrow,
                    artisanProfile,
                    payoutTransaction
                })
            ).rejects.toThrow(
                "Verified work must be recorded inside an active transaction."
            );

            const unchangedJob = await Job.findById(job._id);

            expect(unchangedJob.verifiedWork.isVerified).toBe(false);
        });

        it("rejects missing required information", async () => {
            const session = await startTransaction();

            try {
                await expect(
                    markJobAsVerifiedWork({
                        job,
                        escrow,
                        artisanProfile,
                        payoutTransaction: null,
                        session
                    })
                ).rejects.toThrow(
                    "Missing information required to verify completed work."
                );
            } finally {
                if (session.inTransaction()) {
                    await session.abortTransaction();
                }

                await session.endSession();
            }
        });

        it("rejects escrow that has not been paid", async () => {
            escrow.paymentStatus = "pending";

            const session = await startTransaction();

            await expectVerificationFailure({
                session,
                expectedMessage:
                    "Cannot verify work without a successfully paid escrow."
            });
        });

        it("rejects escrow that has not been released", async () => {
            escrow.escrowStatus = "HELD";

            const session = await startTransaction();

            await expectVerificationFailure({
                session,
                expectedMessage:
                    "Cannot verify work before escrow has been released."
            });
        });

        it("rejects an escrow belonging to another customer", async () => {
            const anotherCustomer = await User.create({
                fullName: "Another Customer",
                email: "another-customer@test.com",
                password: "password123",
                role: "customer"
            });

            escrow.client = anotherCustomer._id;

            const session = await startTransaction();

            await expectVerificationFailure({
                session,
                expectedMessage:
                    "Escrow customer does not match the job customer."
            });
        });

        it("rejects an artisan profile that is not assigned to the job", async () => {
            const anotherArtisan = await User.create({
                fullName: "Another Artisan",
                email: "another-artisan@test.com",
                password: "password123",
                role: "artisan"
            });

            const anotherProfile = await ArtisanProfile.create({
                user: anotherArtisan._id,
                skills: ["Plumbing"],
                yearsOfExperience: 3,
                location: {
                    type: "Point",
                    coordinates: [3.4, 6.5]
                }
            });

            const session = await startTransaction();

            await expectVerificationFailure({
                session,
                expectedMessage:
                    "Artisan profile does not match the assigned artisan.",
                overrides: {
                    artisanProfile: anotherProfile
                }
            });
        });

        it("rejects an escrow belonging to another artisan", async () => {
            const anotherArtisan = await User.create({
                fullName: "Another Artisan",
                email: "another-escrow-artisan@test.com",
                password: "password123",
                role: "artisan"
            });

            escrow.artisan = anotherArtisan._id;

            const session = await startTransaction();

            await expectVerificationFailure({
                session,
                expectedMessage:
                    "Escrow artisan does not match the assigned artisan."
            });
        });

        it("rejects a payout transaction with the wrong transaction type", async () => {
            payoutTransaction.type = "wallet_fund";

            const session = await startTransaction();

            await expectVerificationFailure({
                session,
                expectedMessage:
                    "A valid successful artisan payout was not recorded."
            });
        });

        it("rejects an unsuccessful payout transaction", async () => {
            payoutTransaction.status = "failed";

            const session = await startTransaction();

            await expectVerificationFailure({
                session,
                expectedMessage:
                    "A valid successful artisan payout was not recorded."
            });
        });

        it("rejects a payout transaction belonging to another job", async () => {
            payoutTransaction.job = new mongoose.Types.ObjectId();

            const session = await startTransaction();

            await expectVerificationFailure({
                session,
                expectedMessage:
                    "A valid successful artisan payout was not recorded."
            });
        });

        it("rejects a payout transaction belonging to another artisan", async () => {
            const anotherArtisan = await User.create({
                fullName: "Another Payout Artisan",
                email: "another-payout-artisan@test.com",
                password: "password123",
                role: "artisan"
            });

            payoutTransaction.user = anotherArtisan._id;

            const session = await startTransaction();

            await expectVerificationFailure({
                session,
                expectedMessage:
                    "A valid successful artisan payout was not recorded."
            });
        });

        it("rejects an incorrect artisan payout amount", async () => {
            payoutTransaction.amount = 18000;

            const session = await startTransaction();

            await expectVerificationFailure({
                session,
                expectedMessage:
                    "Artisan payout amount does not match the escrow calculation."
            });
        });

        it("rejects a job that has already been verified", async () => {
            job.verifiedWork = {
                isVerified: true,
                verifiedAt: new Date(),
                escrow: escrow._id,
                payoutTransaction: payoutTransaction._id
            };

            await job.save();

            const session = await startTransaction();

            await expectVerificationFailure({
                session,
                expectedMessage:
                    "This job has already been recorded as verified work.",
                expectedVerified: true
            });
        });

        it("rolls back verification if artisan metric recalculation fails", async () => {
            await ArtisanProfile.deleteOne({
                _id: artisanProfile._id
            });

            const session = await startTransaction();

            try {
                await expect(
                    verifyWork(session)
                ).rejects.toThrow(
                    "Unable to recalculate the artisan's performance metrics."
                );
            } finally {
                if (session.inTransaction()) {
                    await session.abortTransaction();
                }

                await session.endSession();
            }

            const unchangedJob = await Job.findById(job._id);

            expect(unchangedJob.verifiedWork.isVerified).toBe(false);
            expect(unchangedJob.verifiedWork.escrow).toBeNull();
            expect(unchangedJob.verifiedWork.payoutTransaction).toBeNull();
        });
    });
});
