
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
const Wallet = require("../models/Wallet");
const PlatformWallet = require("../models/PlatformWallet");
const Escrow = require("../models/Escrow");
const Transaction = require("../models/Transaction");
const ArtisanProfile = require("../models/ArtisanProfile");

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

describe("Escrow & Dispute Financial Engine", () => {
    let client;
    let artisan;
    let admin;

    let clientToken;
    let adminToken;

    let happyJob;
    let disputeJob;
    let disputeEscrowId;
    let artisanProfile;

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

        artisanProfile = await ArtisanProfile.create({
            user: artisan._id,
            skills: ["plumbing", "electrical"],
            yearsOfExperience: 2,
            bio: "Test artisan profile",
            serviceAreas: ["Lagos"],
            location: {
                type: "Point",
                coordinates: [3.3792, 6.5244]
            }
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
            description: "Completed job for escrow release test",
            category: "plumber",
            budget: FUNDING_AMOUNT,
            agreedPrice: FUNDING_AMOUNT,
            location: "Lagos",
            status: "completed",
            assignedArtisan: artisanProfile._id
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
    });

    describe("2. Releasing the Escrow (Happy Path)", () => {
        it("should release escrow, pay the artisan, record the platform fee, and mark verified work exactly once", async () => {
            // 1. Simulate the funding state created by application acceptance.
            await Wallet.findOneAndUpdate(
                { user: client._id },
                { $inc: { balance: -FUNDING_AMOUNT } }
            );

            await PlatformWallet.create({
                key: "main",
                escrowBalance: FUNDING_AMOUNT
            });

            const escrow = await Escrow.create({
                job: happyJob._id,
                client: client._id,
                artisan: artisan._id,
                amount: FUNDING_AMOUNT,
                reference: `ESC-TEST-${new mongoose.Types.ObjectId()}`,
                paymentStatus: "paid",
                escrowStatus: "HELD"
            });

            // 2. Record the original customer escrow funding transaction.
            await Transaction.create({
                user: client._id,
                job: happyJob._id,
                amount: FUNDING_AMOUNT,
                type: "job_payment_escrow",
                status: "successful",
                reference: `FUND-TEST-${new mongoose.Types.ObjectId()}`,
                description: "Escrow funded during application acceptance"
            });

            // 3. Create the artisan's wallet.
            const artisanWalletBefore = await Wallet.create({
                user: artisan._id,
                balance: 0,
                currency: "NGN"
            });

            // 4. Customer releases the held escrow.
            const res = await authenticatedRequest(
                "patch",
                `/api/escrow/${escrow._id}/release`,
                clientToken
            );

            if (res.statusCode !== 200) {
                console.error("Release Escrow Error:", res.body);
            }

            expect(res.statusCode).toBe(200);
            expect(res.body.success).toBe(true);

            // 5. Verify the financial calculations.
            const platformFee = Math.round(
                FUNDING_AMOUNT * PLATFORM_FEE_RATE * 100
            ) / 100;

            const artisanPayout = FUNDING_AMOUNT - platformFee;

            const [
                updatedArtisanWallet,
                platformWallet,
                escrowRecord,
                updatedJob,
                updatedArtisanProfile,
                payoutTransaction,
                feeTransaction,

            ] = await Promise.all([
                Wallet.findById(artisanWalletBefore._id),
                PlatformWallet.findOne({ key: "main" }),
                Escrow.findById(escrow._id),
                Job.findById(happyJob._id),
                ArtisanProfile.findById(artisanProfile._id),
                Transaction.findOne({
                    job: happyJob._id,
                    type: "job_payment_release"
                }),
                Transaction.findOne({
                    job: happyJob._id,
                    type: "platform_fee"
                })
            ]);

            // 6. Verify the artisan received the correct payout.
            expect(updatedArtisanWallet.balance).toBe(artisanPayout);

            // 7. Verify the platform's financial records.
            expect(platformWallet.escrowBalance).toBe(0);
            expect(platformWallet.balance).toBe(platformFee);
            expect(platformWallet.totalFees).toBe(platformFee);

            // 8. Verify escrow was released.
            expect(escrowRecord.escrowStatus).toBe("RELEASED");
            expect(escrowRecord.platformFee).toBe(platformFee);
            expect(updatedJob.status).toBe("customer_confirmed");

            // 9. Verify both financial ledger entries.
            expect(payoutTransaction).not.toBeNull();
            expect(payoutTransaction.amount).toBe(artisanPayout);
            expect(payoutTransaction.status).toBe("successful");
            expect(payoutTransaction.user.toString()).toBe(artisan._id.toString());

            expect(feeTransaction).not.toBeNull();
            expect(feeTransaction.amount).toBe(platformFee);
            expect(feeTransaction.status).toBe("successful");
            expect(feeTransaction.user).toBeUndefined();

            // 10. Verify the job is marked as verified work.
            expect(updatedJob.verifiedWork.isVerified).toBe(true);
            expect(updatedJob.verifiedWork.escrow.toString()).toBe(
                escrow._id.toString()
            );
            expect(updatedJob.verifiedWork.payoutTransaction.toString()).toBe(
                payoutTransaction._id.toString()
            );

            // 11. Verify the artisan's completed-work counter increased once.
            expect(updatedArtisanProfile.totalJobsCompleted).toBe(1);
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
        it("should prevent moderators from resolving escrow disputes", async () => {
            const disputeRes = await authenticatedRequest(
                "patch",
                `/api/escrow/${disputeEscrowId}/dispute`,
                clientToken
            ).send({
                reason: "Moderator permission regression test."
            });

            expect(disputeRes.statusCode).toBe(200);

            const moderator = await Admin.create({
                name: "Moderator Test",
                email: "moderator@test.com",
                password: "testpassword123",
                role: "moderator",
                isActive: true
            });

            const moderatorToken = generateToken(
                moderator._id,
                moderator.role
            );

            const before = await Promise.all([
                Wallet.findOne({ user: client._id }),
                PlatformWallet.findOne({ key: "main" }),
                Escrow.findById(disputeEscrowId)
            ]);

            const res = await authenticatedRequest(
                "patch",
                `/api/escrow/${disputeEscrowId}/resolve`,
                moderatorToken
            ).send({
                resolution: "REFUNDED"
            });

            expect(res.statusCode).toBe(403);

            const after = await Promise.all([
                Wallet.findOne({ user: client._id }),
                PlatformWallet.findOne({ key: "main" }),
                Escrow.findById(disputeEscrowId)
            ]);

            // The customer's wallet must remain unchanged.
            expect(after[0].balance).toBe(before[0].balance);

            // Platform funds must remain unchanged.
            expect(after[1].escrowBalance).toBe(before[1].escrowBalance);
            expect(after[1].totalFees).toBe(before[1].totalFees);

            // The dispute must remain unresolved.
            expect(after[2].escrowStatus).toBe("DISPUTED");

            // No refund or payout ledger entries may be created.
            const financialTransactionCount = await Transaction.countDocuments({
                job: disputeJob._id,
                type: {
                    $in: [
                        "escrow_refund",
                        "job_payment_release",
                        "platform_fee"
                    ]
                }
            });

            expect(financialTransactionCount).toBe(0);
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
                feeTransaction,
                verifiedJob,
                updatedArtisanProfile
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
                }),
                Job.findById(disputeJob._id),
                ArtisanProfile.findById(artisanProfile._id)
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
            expect(verifiedJob.verifiedWork.isVerified).toBe(false);


            // 9. Verify the platform fee transaction
            expect(feeTransaction).not.toBeNull();
            expect(feeTransaction.amount).toBe(expectedFee);
            expect(feeTransaction.type).toBe("platform_fee");
            expect(feeTransaction.status).toBe("successful");
            expect(updatedArtisanProfile.totalJobsCompleted).toBe(0);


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
            expect(updatedArtisanProfile.tier).toBe("starter");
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
            // Make this job genuinely eligible for customer-authorized release.
            disputeJob.status = "completed";
            disputeJob.agreedPrice = DISPUTE_AMOUNT;
            disputeJob.assignedArtisan = artisanProfile._id;
            await disputeJob.save();

// Record the original escrow funding in the transaction ledger.
            await Transaction.create({
                user: client._id,
                job: disputeJob._id,
                amount: DISPUTE_AMOUNT,
                type: "job_payment_escrow",
                status: "successful",
                reference: `FUND-TEST-${new mongoose.Types.ObjectId()}`,
                description: "Escrow funded during application acceptance"
            });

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
                const verifiedJob = await Job.findById(disputeJob._id);
                const updatedProfile = await ArtisanProfile.findById(artisanProfile._id);

                expect(verifiedJob.verifiedWork.isVerified).toBe(true);
                expect(updatedProfile.totalJobsCompleted).toBe(1);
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
                const verifiedJob = await Job.findById(disputeJob._id);
                const updatedProfile = await ArtisanProfile.findById(artisanProfile._id);

                expect(verifiedJob.verifiedWork.isVerified).toBe(false);
                expect(updatedProfile.totalJobsCompleted).toBe(0);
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
