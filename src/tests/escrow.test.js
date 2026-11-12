
require("./setup.js");

process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";

const request = require("supertest");
const app = require("../../app");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");

const Admin = require("../models/Admin");
const User = require("../models/User");
const Job = require("../models/Job");
const Application = require("../models/Application");
const Wallet = require("../models/Wallet");
const PlatformWallet = require("../models/PlatformWallet");
const Escrow = require("../models/Escrow");
const Transaction = require("../models/Transaction");

const INITIAL_BALANCE = 100000;
const FUNDING_AMOUNT = 20000;
const DISPUTE_AMOUNT = 50000;
const PLATFORM_FEE_RATE = 0.05;

const generateToken = (id, role) =>
    jwt.sign(
        { _id: id, id, userId: id, role },
        process.env.JWT_SECRET
    );

// Reusable authenticated request helpers.
const authenticatedRequest = (method, url, token) =>
    request(app)[method](url).set("Authorization", `Bearer ${token}`);

const fundJob = (jobId, token) =>
    authenticatedRequest("post", `/api/escrow/fund/${jobId}`, token);

// Read all records affected by funding.
const getFundingState = async (jobId, clientId) => {
    const [
        clientWallet,
        platformWallet,
        escrow,
        transaction,
        job
    ] = await Promise.all([
        Wallet.findOne({ user: clientId }),
        PlatformWallet.findOne({ key: "main" }),
        Escrow.findOne({ job: jobId }),
        Transaction.findOne({
            job: jobId,
            type: "escrow_funded"
        }),
        Job.findById(jobId)
    ]);

    return {
        clientWallet,
        platformWallet,
        escrow,
        transaction,
        job
    };
};

// Shared assertions for failed funding transactions.
const expectFundingRollback = async (jobId, clientId) => {
    const state = await getFundingState(jobId, clientId);

    expect(state.clientWallet.balance).toBe(INITIAL_BALANCE);
    expect(state.escrow).toBeNull();
    expect(state.platformWallet).toBeNull();
    expect(state.transaction).toBeNull();
    expect(state.job.status).toBe("open");
};

// Suppress expected server-error logs in tests that deliberately
// simulate a failed database operation.
const suppressConsoleError = () =>
    jest.spyOn(console, "error").mockImplementation(() => {});

// Create another valid job and accepted application for concurrency tests.
const createAcceptedJob = async ({
                                     clientId,
                                     artisanId,
                                     title,
                                     price
                                 }) => {
    const job = await Job.create({
        customer: clientId,
        title,
        description: "Concurrent funding test",
        category: "plumber",
        budget: price,
        location: "Lagos",
        status: "open"
    });

    await Application.create({
        job: job._id,
        artisan: artisanId,
        message: "I will do it.",
        proposedPrice: price,
        status: "accepted"
    });

    return job;
};

describe("Escrow & Dispute Financial Engine", () => {
    let client;
    let artisan;
    let admin;

    let clientToken;
    let adminToken;

    let happyJob;
    let disputeJob;
    let disputeEscrowId;

    beforeEach(async () => {
        client = await User.create({
            fullName: "Client Test",
            email: "client@test.com",
            password: "password",
            role: "customer"
        });

        artisan = await User.create({
            fullName: "Artisan Test",
            email: "artisan@test.com",
            password: "password",
            role: "artisan"
        });

        admin = await Admin.create({
            name: "Admin Test",
            email: "admin@test.com",
            password: "testpassword123",
            role: "super_admin",
            isActive: true
        });

        clientToken = generateToken(client._id, client.role);
        adminToken = generateToken(admin._id, admin.role);

        await Wallet.create({
            user: client._id,
            balance: INITIAL_BALANCE,
            currency: "NGN"
        });

        happyJob = await Job.create({
            customer: client._id,
            title: "Smooth",
            description: "Job 1",
            category: "plumber",
            budget: FUNDING_AMOUNT,
            location: "Lagos",
            status: "open"
        });

        disputeJob = await Job.create({
            customer: client._id,
            title: "Bad",
            description: "Job 2",
            category: "electrician",
            budget: DISPUTE_AMOUNT,
            location: "Lagos",
            status: "open"
        });

        await Application.create({
            job: happyJob._id,
            artisan: artisan._id,
            message: "I will do it.",
            proposedPrice: FUNDING_AMOUNT,
            status: "accepted"
        });

        await Application.create({
            job: disputeJob._id,
            artisan: artisan._id,
            message: "I will try.",
            proposedPrice: DISPUTE_AMOUNT,
            status: "accepted"
        });
    });

    describe("1. Funding the Escrow", () => {
        it("should atomically debit the client, create escrow, and record the funding transaction", async () => {
            const res = await fundJob(happyJob._id, clientToken);

            if (res.statusCode !== 200) {
                console.error("Fund Escrow Error:", res.body);
            }

            expect(res.statusCode).toBe(200);
            expect(res.body.success).toBe(true);

            const state = await getFundingState(
                happyJob._id,
                client._id
            );

            expect(state.clientWallet.balance).toBe(80000);
            expect(state.platformWallet.escrowBalance).toBe(FUNDING_AMOUNT);

            expect(state.escrow).not.toBeNull();
            expect(state.escrow.client.toString()).toBe(client._id.toString());
            expect(state.escrow.artisan.toString()).toBe(artisan._id.toString());
            expect(state.escrow.job.toString()).toBe(happyJob._id.toString());
            expect(state.escrow.amount).toBe(FUNDING_AMOUNT);
            expect(state.escrow.escrowStatus).toBe("HELD");
            expect(state.escrow.paymentStatus).toBe("paid");

            expect(state.transaction).not.toBeNull();
            expect(state.transaction.amount).toBe(FUNDING_AMOUNT);
            expect(state.transaction.status).toBe("successful");

            expect(state.job.status).toBe("assigned");
        });

        it("should roll back every funding change if transaction creation fails", async () => {
            const consoleErrorSpy = suppressConsoleError();

            const transactionCreateSpy = jest
                .spyOn(Transaction, "create")
                .mockRejectedValueOnce(
                    new Error("Simulated transaction ledger failure")
                );

            let res;

            try {
                res = await fundJob(happyJob._id, clientToken);

                expect(transactionCreateSpy).toHaveBeenCalled();
            } finally {
                transactionCreateSpy.mockRestore();
                consoleErrorSpy.mockRestore();
            }

            expect(res.statusCode).toBe(500);
            expect(res.body.success).toBe(false);

            await expectFundingRollback(
                happyJob._id,
                client._id
            );
        });

        it("should roll back all funding changes if Escrow.create() fails", async () => {
            const consoleErrorSpy = suppressConsoleError();

            const escrowCreateSpy = jest
                .spyOn(Escrow, "create")
                .mockRejectedValueOnce(
                    new Error("Simulated escrow creation failure")
                );

            let res;

            try {
                res = await fundJob(happyJob._id, clientToken);

                expect(escrowCreateSpy).toHaveBeenCalled();
            } finally {
                escrowCreateSpy.mockRestore();
                consoleErrorSpy.mockRestore();
            }

            expect(res.statusCode).toBe(500);
            expect(res.body.success).toBe(false);

            await expectFundingRollback(
                happyJob._id,
                client._id
            );
        });

        it("should prevent duplicate funding when two requests happen concurrently", async () => {
            const responses = await Promise.all([
                fundJob(happyJob._id, clientToken),
                fundJob(happyJob._id, clientToken)
            ]);

            const successfulResponses = responses.filter(
                response => response.statusCode === 200
            );

            const failedResponses = responses.filter(
                response => response.statusCode !== 200
            );

            expect(successfulResponses).toHaveLength(1);
            expect(failedResponses).toHaveLength(1);

            expect(failedResponses[0].statusCode).toBe(409);
            expect(failedResponses[0].body.success).toBe(false);

            const state = await getFundingState(
                happyJob._id,
                client._id
            );

            expect(state.clientWallet.balance).toBe(80000);
            expect(state.escrow).not.toBeNull();
            expect(state.platformWallet.escrowBalance).toBe(FUNDING_AMOUNT);
            expect(state.transaction).not.toBeNull();
            expect(state.job.status).toBe("assigned");

            const escrowCount = await Escrow.countDocuments({
                job: happyJob._id
            });

            const transactionCount = await Transaction.countDocuments({
                job: happyJob._id,
                type: "escrow_funded"
            });

            expect(escrowCount).toBe(1);
            expect(transactionCount).toBe(1);
        });

        it("should prevent two different jobs from overspending the same customer wallet concurrently", async () => {
            const availableBalance = 20000;
            const jobPrice = 15000;

            await Wallet.findOneAndUpdate(
                { user: client._id },
                { $set: { balance: availableBalance } }
            );

            happyJob.budget = jobPrice;
            await happyJob.save();

            const firstApplication = await Application.findOne({
                job: happyJob._id,
                status: "accepted"
            });

            expect(firstApplication).toBeTruthy();

            firstApplication.proposedPrice = jobPrice;
            await firstApplication.save();

            const secondJob = await createAcceptedJob({
                clientId: client._id,
                artisanId: artisan._id,
                title: "Second concurrent funding test job",
                price: jobPrice
            });

            const responses = await Promise.all([
                fundJob(happyJob._id, clientToken),
                fundJob(secondJob._id, clientToken)
            ]);

            const successfulResponses = responses.filter(
                response => response.statusCode === 200
            );

            const failedResponses = responses.filter(
                response => response.statusCode !== 200
            );

            expect(successfulResponses).toHaveLength(1);
            expect(failedResponses).toHaveLength(1);

            expect(failedResponses[0].statusCode).toBe(409);
            expect(failedResponses[0].body.success).toBe(false);
            expect(failedResponses[0].body.message).toMatch(
                /Insufficient wallet balance/i
            );

            const updatedWallet = await Wallet.findOne({
                user: client._id
            });

            expect(updatedWallet.balance).toBe(5000);

            const jobIds = [happyJob._id, secondJob._id];

            const escrows = await Escrow.find({
                job: { $in: jobIds }
            });

            expect(escrows).toHaveLength(1);
            expect(escrows[0].amount).toBe(jobPrice);
            expect(escrows[0].escrowStatus).toBe("HELD");
            expect(escrows[0].paymentStatus).toBe("paid");

            const platformWallet = await PlatformWallet.findOne({
                key: "main"
            });

            expect(platformWallet.escrowBalance).toBe(jobPrice);

            const fundingTransactions = await Transaction.find({
                job: { $in: jobIds },
                type: "escrow_funded"
            });

            expect(fundingTransactions).toHaveLength(1);
            expect(fundingTransactions[0].amount).toBe(jobPrice);
            expect(fundingTransactions[0].status).toBe("successful");

            const updatedJobs = await Job.find({
                _id: { $in: jobIds }
            });

            const assignedJobs = updatedJobs.filter(
                job => job.status === "assigned"
            );

            const openJobs = updatedJobs.filter(
                job => job.status === "open"
            );

            expect(assignedJobs).toHaveLength(1);
            expect(openJobs).toHaveLength(1);
        });
    });

    describe("2. Releasing the Escrow (Happy Path)", () => {
        it("should pay the artisan and take a 5% platform fee", async () => {
            const fundRes = await fundJob(
                happyJob._id,
                clientToken
            );

            if (fundRes.statusCode !== 200) {
                console.error("Fund Escrow Error:", fundRes.body);
            }

            expect(fundRes.statusCode).toBe(200);

            const happyEscrowId = fundRes.body.escrow._id;

            await Wallet.create({
                user: artisan._id,
                balance: 0,
                currency: "NGN"
            });

            const res = await authenticatedRequest(
                "patch",
                `/api/escrow/${happyEscrowId}/release`,
                clientToken
            );

            if (res.statusCode !== 200) {
                console.error("Release Escrow Error:", res.body);
            }

            expect(res.statusCode).toBe(200);

            const artisanWallet = await Wallet.findOne({
                user: artisan._id
            });

            const platformWallet = await PlatformWallet.findOne({
                key: "main"
            });

            const escrowRecord = await Escrow.findById(happyEscrowId);

            const platformFee = FUNDING_AMOUNT * PLATFORM_FEE_RATE;
            const artisanPayout = FUNDING_AMOUNT - platformFee;

            expect(artisanWallet.balance).toBe(artisanPayout);
            expect(platformWallet.escrowBalance).toBe(0);
            expect(platformWallet.totalFees).toBe(platformFee);
            expect(escrowRecord.escrowStatus).toBe("RELEASED");
            expect(escrowRecord.platformFee).toBe(platformFee);
        });
    });

    describe("3. Disputing & Refunding", () => {
        beforeEach(async () => {
            const escrow = await Escrow.create({
                job: disputeJob._id,
                client: client._id,
                artisan: artisan._id,
                amount: DISPUTE_AMOUNT,
                reference: `ESC-TEST-${new mongoose.Types.ObjectId()}`,
                paymentStatus: "paid",
                escrowStatus: "HELD"
            });

            disputeEscrowId = escrow._id;

            await Wallet.findOneAndUpdate(
                { user: client._id },
                { $inc: { balance: -DISPUTE_AMOUNT } }
            );

            await PlatformWallet.findOneAndUpdate(
                { key: "main" },
                { $inc: { escrowBalance: DISPUTE_AMOUNT } },
                { upsert: true, new: true }
            );
        });

        afterEach(() => {
            jest.restoreAllMocks();
        });

        it("should allow a client to freeze the funds", async () => {
            const res = await authenticatedRequest(
                "patch",
                `/api/escrow/${disputeEscrowId}/dispute`,
                clientToken
            ).send({
                reason: "Artisan never showed up."
            });

            if (res.statusCode !== 200) {
                console.error("Dispute Error:", res.body);
            }

            expect(res.statusCode).toBe(200);

            const escrowRecord = await Escrow.findById(disputeEscrowId);

            expect(escrowRecord.escrowStatus).toBe("DISPUTED");
            expect(escrowRecord.disputeReason).toContain(
                "Artisan never showed up"
            );
        });


        it("should refund the client and record the refund transaction", async () => {
            const disputeRes = await authenticatedRequest(
                "patch",
                `/api/escrow/${disputeEscrowId}/dispute`,
                clientToken
            ).send({
                reason: "Artisan never showed up."
            });

            expect(disputeRes.statusCode).toBe(200);

            const res = await authenticatedRequest(
                "patch",
                `/api/escrow/${disputeEscrowId}/resolve`,
                adminToken
            ).send({
                resolution: "REFUNDED"
            });

            if (res.statusCode !== 200) {
                console.error("Admin Resolve Error:", res.body);
            }

            expect(res.statusCode).toBe(200);

            // 1. Read the updated financial records.
            const [
                clientWallet,
                platformWallet,
                escrowRecord,
                refundTransaction
            ] = await Promise.all([
                Wallet.findOne({ user: client._id }),

                PlatformWallet.findOne({ key: "main" }),

                Escrow.findById(disputeEscrowId),

                Transaction.findOne({
                    job: disputeJob._id,
                    type: "escrow_refund"
                })
            ]);

            // 2. Verify the client's refund.
            expect(clientWallet.balance).toBe(INITIAL_BALANCE);

            // 3. Verify the platform's escrow balance.
            expect(platformWallet.escrowBalance).toBe(0);

            // 4. A refund must not generate platform revenue.
            expect(platformWallet.totalFees).toBe(0);

            // 5. Verify the escrow lifecycle.
            expect(escrowRecord.escrowStatus).toBe("REFUNDED");
            expect(escrowRecord.platformFee).toBe(0);
            expect(escrowRecord.resolvedBy.toString()).toBe(admin._id.toString());

            // 6. Verify the financial ledger.
            expect(refundTransaction).not.toBeNull();
            expect(refundTransaction.user.toString()).toBe(client._id.toString());
            expect(refundTransaction.job.toString()).toBe(disputeJob._id.toString());
            expect(refundTransaction.amount).toBe(DISPUTE_AMOUNT);
            expect(refundTransaction.type).toBe("escrow_refund");
            expect(refundTransaction.status).toBe("successful");
            expect(refundTransaction.reference).toBeTruthy();

            // 7. There must be exactly one refund record for this job.
            const refundCount = await Transaction.countDocuments({
                job: disputeJob._id,
                type: "escrow_refund"
            });

            expect(refundCount).toBe(1);
        });
        it("should force-release disputed funds to the artisan and record both transactions", async () => {
            // 1. Client raises a dispute
            const disputeRes = await authenticatedRequest(
                "patch",
                `/api/escrow/${disputeEscrowId}/dispute`,
                clientToken
            ).send({
                reason: "Artisan completed the job, but there is a disagreement."
            });

            expect(disputeRes.statusCode).toBe(200);

            // 2. Create the artisan's wallet
            await Wallet.create({
                user: artisan._id,
                balance: 0,
                currency: "NGN"
            });

            // 3. Admin forces the release
            const res = await authenticatedRequest(
                "patch",
                `/api/escrow/${disputeEscrowId}/resolve`,
                adminToken
            ).send({
                resolution: "FORCED_RELEASED"
            });

            if (res.statusCode !== 200) {
                console.error("Forced Release Error:", res.body);
            }

            expect(res.statusCode).toBe(200);

            // 4. Calculate the expected fee and artisan payout
            const expectedFee = DISPUTE_AMOUNT * PLATFORM_FEE_RATE;
            const expectedPayout = DISPUTE_AMOUNT - expectedFee;

            // 5. Fetch the updated financial records
            const [
                artisanWallet,
                platformWallet,
                escrowRecord,
                payoutTransaction,
                feeTransaction
            ] = await Promise.all([
                Wallet.findOne({ user: artisan._id }),
                PlatformWallet.findOne({ key: "main" }),
                Escrow.findById(disputeEscrowId),
                Transaction.findOne({
                    job: disputeJob._id,
                    type: "job_payment_release"
                }),
                Transaction.findOne({
                    job: disputeJob._id,
                    type: "platform_fee"
                })
            ]);

            // 6. Verify the money movement
            expect(artisanWallet.balance).toBe(expectedPayout);
            expect(platformWallet.escrowBalance).toBe(0);
            expect(platformWallet.totalFees).toBe(expectedFee);

            // 7. Verify the escrow resolution
            expect(escrowRecord.escrowStatus).toBe("FORCED_RELEASED");
            expect(escrowRecord.platformFee).toBe(expectedFee);
            expect(escrowRecord.resolvedBy.toString()).toBe(admin._id.toString());

            // 8. Verify the artisan payout transaction
            expect(payoutTransaction).not.toBeNull();
            expect(payoutTransaction.user.toString()).toBe(artisan._id.toString());
            expect(payoutTransaction.amount).toBe(expectedPayout);
            expect(payoutTransaction.type).toBe("job_payment_release");
            expect(payoutTransaction.status).toBe("successful");

            // 9. Verify the platform fee transaction
            expect(feeTransaction).not.toBeNull();
            expect(feeTransaction.amount).toBe(expectedFee);
            expect(feeTransaction.type).toBe("platform_fee");
            expect(feeTransaction.status).toBe("successful");

            // 10. Ensure each transaction was recorded exactly once
            const [payoutCount, feeCount, refundCount] = await Promise.all([
                Transaction.countDocuments({
                    job: disputeJob._id,
                    type: "job_payment_release"
                }),
                Transaction.countDocuments({
                    job: disputeJob._id,
                    type: "platform_fee"
                }),
                Transaction.countDocuments({
                    job: disputeJob._id,
                    type: "escrow_refund"
                })
            ]);

            expect(payoutCount).toBe(1);
            expect(feeCount).toBe(1);
            expect(refundCount).toBe(0);
        });

        it("should prevent duplicate refunds when two admin requests resolve the same dispute concurrently", async () => {
            // 1. Client raises a dispute
            const disputeRes = await authenticatedRequest(
                "patch",
                `/api/escrow/${disputeEscrowId}/dispute`,
                clientToken
            ).send({
                reason: "Artisan never showed up."
            });

            expect(disputeRes.statusCode).toBe(200);

            // 2. Submit two refund requests simultaneously
            const requests = await Promise.all([
                authenticatedRequest(
                    "patch",
                    `/api/escrow/${disputeEscrowId}/resolve`,
                    adminToken
                ).send({ resolution: "REFUNDED" }),

                authenticatedRequest(
                    "patch",
                    `/api/escrow/${disputeEscrowId}/resolve`,
                    adminToken
                ).send({ resolution: "REFUNDED" })
            ]);

            // 3. Exactly one request must succeed
            const successfulRequests = requests.filter(
                (response) => response.statusCode === 200
            );

            expect(successfulRequests).toHaveLength(1);

            // 4. Verify the final financial state
            const [
                clientWallet,
                platformWallet,
                escrowRecord,
                refundCount
            ] = await Promise.all([
                Wallet.findOne({ user: client._id }),
                PlatformWallet.findOne({ key: "main" }),
                Escrow.findById(disputeEscrowId),
                Transaction.countDocuments({
                    job: disputeJob._id,
                    type: "escrow_refund"
                })
            ]);

            expect(clientWallet.balance).toBe(INITIAL_BALANCE);
            expect(platformWallet.escrowBalance).toBe(0);
            expect(platformWallet.totalFees).toBe(0);

            expect(escrowRecord.escrowStatus).toBe("REFUNDED");
            expect(refundCount).toBe(1);
        });

        it("should prevent escrow release and dispute creation from both succeeding concurrently", async () => {
            // 1. Create the artisan wallet required by releaseEscrow
            await Wallet.create({
                user: artisan._id,
                balance: 0,
                currency: "NGN"
            });

            // 2. Race release against dispute creation
            const [releaseRes, disputeRes] = await Promise.all([
                authenticatedRequest(
                    "patch",
                    `/api/escrow/${disputeEscrowId}/release`,
                    clientToken
                ),

                authenticatedRequest(
                    "patch",
                    `/api/escrow/${disputeEscrowId}/dispute`,
                    clientToken
                ).send({
                    reason: "I want to dispute this payment."
                })
            ]);

            // 3. Exactly one operation must succeed
            const successfulRequests = [releaseRes, disputeRes].filter(
                (response) => response.statusCode === 200
            );

            expect(successfulRequests).toHaveLength(1);

            // 4. Read the final financial state
            const [
                artisanWallet,
                platformWallet,
                escrowRecord,
                payoutCount,
                refundCount
            ] = await Promise.all([
                Wallet.findOne({ user: artisan._id }),
                PlatformWallet.findOne({ key: "main" }),
                Escrow.findById(disputeEscrowId),
                Transaction.countDocuments({
                    job: disputeJob._id,
                    type: "job_payment_release"
                }),
                Transaction.countDocuments({
                    job: disputeJob._id,
                    type: "escrow_refund"
                })
            ]);

            // 5. Verify that only one final state was committed
            if (releaseRes.statusCode === 200) {
                expect(disputeRes.statusCode).not.toBe(200);

                expect(escrowRecord.escrowStatus).toBe("RELEASED");
                expect(artisanWallet.balance).toBe(
                    DISPUTE_AMOUNT * (1 - PLATFORM_FEE_RATE)
                );
                expect(platformWallet.escrowBalance).toBe(0);
                expect(platformWallet.totalFees).toBe(
                    DISPUTE_AMOUNT * PLATFORM_FEE_RATE
                );
                expect(payoutCount).toBe(1);
                expect(refundCount).toBe(0);
            } else {
                expect(disputeRes.statusCode).toBe(200);

                expect(escrowRecord.escrowStatus).toBe("DISPUTED");
                expect(artisanWallet.balance).toBe(0);
                expect(platformWallet.escrowBalance).toBe(DISPUTE_AMOUNT);
                expect(platformWallet.totalFees).toBe(0);
                expect(payoutCount).toBe(0);
                expect(refundCount).toBe(0);
            }
        });

    });
});
