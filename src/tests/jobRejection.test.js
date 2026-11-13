
require("./setup.js");

process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";

const request = require("supertest");
const app = require("../../app");
const jwt = require("jsonwebtoken");

const User = require("../models/User");
const Job = require("../models/Job");
const ArtisanProfile = require("../models/ArtisanProfile");
const Application = require("../models/Application");
const Wallet = require("../models/Wallet");
const PlatformWallet = require("../models/PlatformWallet");
const Escrow = require("../models/Escrow");
const Transaction = require("../models/Transaction");

const REFUND_AMOUNT = 20000;
const INITIAL_CLIENT_BALANCE = 80000;
const INITIAL_ESCROW_BALANCE = 20000;

const generateToken = (id, role) =>
    jwt.sign(
        { _id: id, id, userId: id, role },
        process.env.JWT_SECRET
    );

const rejectJob = (jobId, token) =>
    request(app)
        .patch(`/api/job/${jobId}/reject`)
        .set("Authorization", `Bearer ${token}`);

const suppressConsoleError = () =>
    jest.spyOn(console, "error").mockImplementation(() => {});

describe("Artisan Job Rejection and Escrow Refund", () => {
    let client;
    let artisan;
    let artisanProfile;
    let job;
    let application;

    let artisanToken;

    beforeEach(async () => {
        client = await User.create({
            fullName: "Refund Client",
            email: "refundclient@test.com",
            password: "password",
            role: "customer"
        });

        artisan = await User.create({
            fullName: "Refund Artisan",
            email: "refundartisan@test.com",
            password: "password",
            role: "artisan"
        });

        artisanToken = generateToken(artisan._id, artisan.role);

        artisanProfile = await ArtisanProfile.create({
            user: artisan._id,
            skills: ["plumbing"],
            yearsOfExperience: 3,
            location: {
                type: "Point",
                coordinates: [3.3792, 6.5244]
            }
        });

        job = await Job.create({
            customer: client._id,
            title: "Kitchen Plumbing Repair",
            description: "Repair a leaking kitchen pipe.",
            category: "plumber",
            budget: REFUND_AMOUNT,
            agreedPrice: REFUND_AMOUNT,
            location: "Lagos",
            status: "assigned",
            assignedArtisan: artisanProfile._id
        });

        application = await Application.create({
            artisan: artisan._id,
            job: job._id,
            message: "I can handle this plumbing job.",
            proposedPrice: REFUND_AMOUNT,
            agreedPrice: REFUND_AMOUNT,
            status: "accepted"
        });

        await Wallet.create({
            user: client._id,
            balance: INITIAL_CLIENT_BALANCE,
            currency: "NGN"
        });

        await PlatformWallet.create({
            key: "main",
            escrowBalance: INITIAL_ESCROW_BALANCE,
            totalFees: 0,
            currency: "NGN"
        });

        await Escrow.create({
            client: client._id,
            artisan: artisan._id,
            job: job._id,
            amount: REFUND_AMOUNT,
            platformFee: 1000,
            reference: `ESC-REJECT-${job._id}`,
            paymentStatus: "paid",
            escrowStatus: "HELD"
        });
    });

    describe("Successful rejection", () => {
        it("should reopen the job and refund the customer exactly once", async () => {
            const response = await rejectJob(job._id, artisanToken);

            expect(response.statusCode).toBe(200);
            expect(response.body.success).toBe(true);

            const [
                updatedJob,
                updatedApplication,
                updatedClientWallet,
                updatedPlatformWallet,
                updatedEscrow,
                refundTransactions
            ] = await Promise.all([
                Job.findById(job._id),
                Application.findById(application._id),
                Wallet.findOne({ user: client._id }),
                PlatformWallet.findOne({ key: "main" }),
                Escrow.findOne({ job: job._id }),
                Transaction.find({
                    job: job._id,
                    type: "escrow_refund"
                })
            ]);

            // Job must become available again.
            expect(updatedJob.status).toBe("open");
            expect(updatedJob.assignedArtisan).toBeNull();
            expect(updatedJob.agreedPrice).toBeNull();

            // Accepted application must be withdrawn.
            expect(updatedApplication.status).toBe("withdrawn");

            // Customer must receive the full refund.
            expect(updatedClientWallet.balance).toBe(
                INITIAL_CLIENT_BALANCE + REFUND_AMOUNT
            );

            // Platform escrow balance must decrease.
            expect(updatedPlatformWallet.escrowBalance).toBe(0);

            // Escrow must no longer be held.
            expect(updatedEscrow.escrowStatus).toBe("REFUNDED");
            expect(updatedEscrow.paymentStatus).toBe("paid");

            // Exactly one refund transaction must exist.
            expect(refundTransactions).toHaveLength(1);
            expect(refundTransactions[0].amount).toBe(REFUND_AMOUNT);
            expect(refundTransactions[0].status).toBe("successful");
        });

        it("should not refund the customer a second time", async () => {
            const firstResponse = await rejectJob(job._id, artisanToken);

            expect(firstResponse.statusCode).toBe(200);

            const secondResponse = await rejectJob(job._id, artisanToken);

            expect(secondResponse.statusCode).toBe(400);

            const [
                updatedClientWallet,
                updatedPlatformWallet,
                refundTransactions
            ] = await Promise.all([
                Wallet.findOne({ user: client._id }),
                PlatformWallet.findOne({ key: "main" }),
                Transaction.find({
                    job: job._id,
                    type: "escrow_refund"
                })
            ]);

            expect(updatedClientWallet.balance).toBe(
                INITIAL_CLIENT_BALANCE + REFUND_AMOUNT
            );

            expect(updatedPlatformWallet.escrowBalance).toBe(0);
            expect(refundTransactions).toHaveLength(1);
        });
    });

    describe("Transaction rollback", () => {
        it("should roll back all financial changes if refund transaction creation fails", async () => {
            const consoleErrorSpy = suppressConsoleError();

            const transactionCreateSpy = jest
                .spyOn(Transaction, "create")
                .mockRejectedValueOnce(
                    new Error("Simulated refund ledger failure")
                );

            let response;

            try {
                response = await rejectJob(job._id, artisanToken);
            } finally {
                transactionCreateSpy.mockRestore();
                consoleErrorSpy.mockRestore();
            }

            expect(response.statusCode).toBe(500);
            expect(response.body.success).toBe(false);

            const [
                updatedJob,
                updatedApplication,
                updatedClientWallet,
                updatedPlatformWallet,
                updatedEscrow,
                refundTransactions
            ] = await Promise.all([
                Job.findById(job._id),
                Application.findById(application._id),
                Wallet.findOne({ user: client._id }),
                PlatformWallet.findOne({ key: "main" }),
                Escrow.findOne({ job: job._id }),
                Transaction.find({
                    job: job._id,
                    type: "escrow_refund"
                })
            ]);

            // Every change must be rolled back.
            expect(updatedJob.status).toBe("assigned");
            expect(updatedJob.assignedArtisan.toString()).toBe(
                artisanProfile._id.toString()
            );
            expect(updatedJob.agreedPrice).toBe(REFUND_AMOUNT);

            expect(updatedApplication.status).toBe("accepted");

            expect(updatedClientWallet.balance).toBe(
                INITIAL_CLIENT_BALANCE
            );

            expect(updatedPlatformWallet.escrowBalance).toBe(
                INITIAL_ESCROW_BALANCE
            );

            expect(updatedEscrow.escrowStatus).toBe("HELD");

            expect(refundTransactions).toHaveLength(0);
        });
    });
});
