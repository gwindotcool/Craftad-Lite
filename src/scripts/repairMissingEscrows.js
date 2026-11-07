// src/scripts/repairMissingEscrows.js

require("dotenv").config();
const { URL } = require("url");
const mongoose = require("mongoose");

const Job = require("../models/Job");
const User = require("../models/User");
const Application = require("../models/Application");
const ArtisanProfile = require("../models/ArtisanProfile");
const PlatformWallet = require("../models/PlatformWallet");
const Escrow = require("../models/Escrow");
const Transaction = require("../models/Transaction");

const APPROVAL_VALUE = "YES";
const APPLY_REQUESTED = process.argv.includes("--apply");
const APPROVAL_GRANTED = process.env.APPROVE_MISSING_ESCROW_REPAIR === APPROVAL_VALUE;

const TARGETS = [
    {
        label: "Kitchen sink",
        jobId: "6ada377388042a0753d2ff64",
        applicationId: "6ada7dc7841d7cea02be215e",
        customerId: "6ada36a988042a0753d2ff3d",
        artisanId: "6ad5456afe728ba2bf155626",
        reference: "ESC-6929F48327AC",
        amount: 50000
    },
    {
        label: "Carpentry",
        jobId: "6ae63212dd4a447bfa4f3e0d",
        applicationId: "6ae6667f80acba256c117a8b",
        customerId: "6ada36a988042a0753d2ff3d",
        artisanId: "6ae633f6dd4a447bfa4f3e18",
        reference: "ESC-E8DCD998A666",
        amount: 5000
    }
];

const PERMANENTLY_BLOCKED_TARGETS = [
    {
        jobId: "6ada377388042a0753d2ff64",
        reference: "ESC-6929F48327AC",
        reason: "Already repaired and released"
    },
    {
        jobId: "6ae63212dd4a447bfa4f3e0d",
        reference: "ESC-E8DCD998A666",
        reason: "Already repaired and released"
    }
];

function assertTargetsAreEligible() {
    for (const target of TARGETS) {
        const blocked = PERMANENTLY_BLOCKED_TARGETS.find(
            (item) => item.jobId === target.jobId || item.reference === target.reference
        );

        assert(
            !blocked,
            [
                `BLOCKED TARGET: ${target.label}`,
                `Job ID: ${target.jobId}`,
                `Reference: ${target.reference}`,
                `Reason: ${blocked?.reason}`,
                "This historical record must not be repaired again."
            ].join("\n")
        );
    }
}

const BLOCKING_TRANSACTION_TYPES = [
    "job_payment_release",
    "escrow_refund",
    "platform_fee",
    "withdrawal"
];

const toId = (value) => value?.toString() || null;
const amount = (value) => Math.round(Number(value || 0));

function assert(condition, message) {
    if (!condition) {
        throw new Error(message);
    }
}

function objectId(value, label) {
    assert(mongoose.Types.ObjectId.isValid(value), `Invalid ObjectId for ${label}: ${value}`);
    return new mongoose.Types.ObjectId(value);
}

async function inspectTarget(target, session) {
    const jobId = objectId(target.jobId, "job");
    const applicationId = objectId(target.applicationId, "application");
    const customerId = objectId(target.customerId, "customer");
    const artisanId = objectId(target.artisanId, "artisan");

    const jobQuery = Job.findById(jobId);
    const applicationQuery = Application.findById(applicationId);
    const customerQuery = User.findById(customerId).select("_id role");
    const artisanQuery = User.findById(artisanId).select("_id role");
    const profileQuery = ArtisanProfile.findOne({ user: artisanId });
    const applicationsQuery = Application.find({ job: jobId });
    const transactionsQuery = Transaction.find({ $or: [{ job: jobId }, { reference: target.reference }] });

    // ARCHITECTURE FIX: countDocuments runs infinitely faster and avoids OOM risks.
    const escrowsCountQuery = Escrow.countDocuments({ $or: [{ job: jobId }, { reference: target.reference }] });

    if (session) {
        jobQuery.session(session);
        applicationQuery.session(session);
        customerQuery.session(session);
        artisanQuery.session(session);
        profileQuery.session(session);
        applicationsQuery.session(session);
        transactionsQuery.session(session);
        escrowsCountQuery.session(session);
    }

    const job = await jobQuery.lean();
    const application = await applicationQuery.lean();
    const customer = await customerQuery.lean();
    const artisan = await artisanQuery.lean();
    const profile = await profileQuery.lean();
    const applications = await applicationsQuery.lean();
    const transactions = await transactionsQuery.lean();
    const existingEscrowsCount = await escrowsCountQuery;

    assert(job, `${target.label}: job does not exist.`);
    assert(application, `${target.label}: application does not exist.`);
    assert(customer, `${target.label}: customer does not exist.`);
    assert(artisan, `${target.label}: artisan does not exist.`);
    assert(profile, `${target.label}: artisan profile does not exist.`);
    assert(customer.role === "customer", `${target.label}: expected customer account.`);
    assert(artisan.role === "artisan", `${target.label}: expected artisan account.`);
    assert(toId(job.customer) === target.customerId, `${target.label}: job customer mismatch.`);
    assert(toId(application.job) === target.jobId, `${target.label}: application job mismatch.`);
    assert(toId(application.artisan) === target.artisanId, `${target.label}: application artisan mismatch.`);
    assert(application.status === "accepted", `${target.label}: application is not accepted.`);
    assert(amount(application.proposedPrice) === target.amount, `${target.label}: application price mismatch.`);

    const acceptedApplications = applications.filter((item) => item.status === "accepted");
    assert(acceptedApplications.length === 1, `${target.label}: expected exactly one accepted application; found ${acceptedApplications.length}.`);
    assert(toId(acceptedApplications[0]._id) === target.applicationId, `${target.label}: unexpected accepted application.`);
    assert(toId(profile.user) === target.artisanId, `${target.label}: artisan profile user mismatch.`);
    assert(toId(job.assignedArtisan) === toId(profile._id), `${target.label}: assigned artisan mismatch.`);
    assert(job.status === "completed", `${target.label}: job is not in completed status.`);
    assert(amount(job.agreedPrice) === target.amount, `${target.label}: job agreed price mismatch.`);

    // ARCHITECTURE FIX: Checks a fast integer count instead of loading potentially duplicated escrows into RAM.
    assert(existingEscrowsCount === 0, `${target.label}: an escrow already exists for this job or reference.`);
    assert(transactions.length === 1, `${target.label}: expected exactly one transaction linked by job or reference; found ${transactions.length}.`);

    const payment = transactions[0];
    assert(toId(payment.user) === target.customerId, `${target.label}: payment customer mismatch.`);
    assert(toId(payment.job) === target.jobId, `${target.label}: payment job mismatch.`);
    assert(payment.reference === target.reference, `${target.label}: original payment reference mismatch.`);
    assert(payment.type === "job_payment_escrow", `${target.label}: original transaction is not job_payment_escrow.`);
    assert(payment.status === "successful", `${target.label}: original payment was not successful.`);
    assert(amount(payment.amount) === target.amount, `${target.label}: original payment amount mismatch.`);

    const participantTransactionsQuery = Transaction.countDocuments({
        user: { $in: [customerId, artisanId] },
        type: { $in: BLOCKING_TRANSACTION_TYPES },
        status: "successful"
    });

    if (session) participantTransactionsQuery.session(session);

    const participantFinancialTransactionsCount = await participantTransactionsQuery;
    assert(participantFinancialTransactionsCount === 0, `${target.label}: participant has successful payout/refund/fee/withdrawal transactions. Manual review required.`);

    return {
        label: target.label,
        jobId,
        customerId,
        artisanId,
        amount: target.amount,
        reference: target.reference,
        originalTransactionId: toId(payment._id),
        jobStatus: job.status,
        applicationStatus: application.status,
        proposedEscrow: {
            job: jobId,
            client: customerId,
            artisan: artisanId,
            amount: target.amount,
            platformFee: 0,
            reference: target.reference,
            paymentStatus: "paid",
            escrowStatus: "HELD"
        }
    };
}

function assertSafeEnvironment() {
    assert(process.env.NODE_ENV !== "production", "Repair script is disabled in production.");
    assert(process.env.CRAFTAD_REPAIR_ENV === "local-recovery", "Set CRAFTAD_REPAIR_ENV=local-recovery to use this restricted tool.");

    const uri = process.env.MONGODB_URI;
    assert(uri, "MONGODB_URI is missing.");

    // ARCHITECTURE FIX: Pull Expected Database from Environment to prevent hardcoded deployment traps.
    assert(process.env.EXPECTED_DATABASE_NAME, "EXPECTED_DATABASE_NAME is missing.");

    let hostname;
    try {
        hostname = new URL(uri).hostname.toLowerCase();
    } catch {
        throw new Error("MONGODB_URI is not a valid MongoDB connection URL.");
    }

    const allowedHosts = (process.env.ESCROW_REPAIR_ALLOWED_HOSTS || "")
        .split(",")
        .map((host) => host.trim().toLowerCase())
        .filter(Boolean);

    assert(allowedHosts.length > 0, "ESCROW_REPAIR_ALLOWED_HOSTS must explicitly list approved MongoDB hosts.");
    assert(allowedHosts.includes(hostname), `MongoDB host "${hostname}" is not on the repair allowlist.`);
}

async function preflight(session) {
    const platformQuery = PlatformWallet.findOne({ key: "main" });
    const activeEscrowQuery = Escrow.find({ escrowStatus: { $in: ["HELD", "DISPUTED"] } }).select("amount escrowStatus");

    if (session) {
        platformQuery.session(session);
        activeEscrowQuery.session(session);
    }

    const platformWallet = await platformQuery.lean();
    const activeEscrows = await activeEscrowQuery.lean();
    assert(platformWallet, "Main PlatformWallet document does not exist.");

    const existingLiability = activeEscrows.reduce((total, escrow) => total + amount(escrow.amount), 0);
    const targetTotal = TARGETS.reduce((total, target) => total + target.amount, 0);
    const currentPlatformEscrowBalance = amount(platformWallet.escrowBalance);

    const inspectedTargets = [];
    for (const target of TARGETS) {
        inspectedTargets.push(await inspectTarget(target, session));
    }

    return {
        inspectedTargets,
        platformWallet: {
            balance: amount(platformWallet.balance),
            escrowBalance: currentPlatformEscrowBalance,
            totalFees: amount(platformWallet.totalFees)
        },
        existingActiveEscrowLiability: existingLiability,
        targetTotal,
        expectedLiabilityAfterRepair: existingLiability + targetTotal
    };
}

async function main() {
    assertSafeEnvironment();
    assertTargetsAreEligible();

    if (APPLY_REQUESTED && !APPROVAL_GRANTED) {
        throw new Error("Apply requested, but explicit approval is missing. Set APPROVE_MISSING_ESCROW_REPAIR=YES.");
    }

    const mode = APPLY_REQUESTED ? "APPLY" : "DRY_RUN";
    const EXPECTED_DATABASE = process.env.EXPECTED_DATABASE_NAME;

    console.log("\nCRAFTAD MISSING ESCROW REPAIR");
    console.log(`Mode: ${mode}`);
    console.log(`Expected database: ${EXPECTED_DATABASE}`);
    console.log("Customer wallets will not be changed.");
    console.log("Artisan wallets will not be changed.");
    console.log("Transaction records will not be changed.\n");

    await mongoose.connect(process.env.MONGODB_URI);
    const databaseName = mongoose.connection.db.databaseName;
    console.log(`Connected database: ${databaseName}`);

    assert(databaseName === EXPECTED_DATABASE, `Wrong database. Connected to "${databaseName}". Expected "${EXPECTED_DATABASE}".`);

    if (!APPLY_REQUESTED) {
        const report = await preflight(null);
        console.log("\nDRY-RUN PREFLIGHT PASSED");
        console.log(JSON.stringify({
            mode: "READ_ONLY_DRY_RUN",
            writesPerformed: false,
            targetJobs: report.inspectedTargets.map((target) => ({
                label: target.label,
                jobId: toId(target.jobId),
                amount: target.amount,
                reference: target.reference,
                proposedEscrowStatus: "HELD",
                proposedPaymentStatus: "paid"
            })),
            platformWallet: report.platformWallet,
            existingActiveEscrowLiability: report.existingActiveEscrowLiability,
            targetTotal: report.targetTotal,
            expectedLiabilityAfterRepair: report.expectedLiabilityAfterRepair,
            nextStep: "Review the report. No records were created."
        }, null, 2));
        return;
    }

    const session = await mongoose.startSession();
    let appliedReport;

    try {
        await session.withTransaction(async () => {
            const report = await preflight(session);
            const escrowDocuments = report.inspectedTargets.map((target) => target.proposedEscrow);

            // ARCHITECTURE FIX: 1. Create the escrows atomically.
            await Escrow.create(escrowDocuments, { session, ordered: true });

            // ARCHITECTURE FIX: 2. Atomically increment the Platform Wallet's escrow balance 
            // by the target total so the ledger remains mathematically sound.
            await PlatformWallet.updateOne(
                { key: "main" },
                { $inc: { escrowBalance: report.targetTotal } },
                { session }
            );

            const created = await Escrow.find({
                job: { $in: report.inspectedTargets.map((item) => item.jobId) }
            }).session(session).lean();

            assert(created.length === TARGETS.length, `Expected ${TARGETS.length} escrow documents after insertion; found ${created.length}.`);

            for (const target of report.inspectedTargets) {
                const matching = created.filter((escrow) => toId(escrow.job) === toId(target.jobId));
                assert(matching.length === 1, `${target.label}: inserted escrow count is not exactly one.`);

                const escrow = matching[0];
                assert(
                    escrow.reference === target.reference &&
                    amount(escrow.amount) === target.amount &&
                    escrow.paymentStatus === "paid" &&
                    escrow.escrowStatus === "HELD" &&
                    toId(escrow.client) === toId(target.customerId) &&
                    toId(escrow.artisan) === toId(target.artisanId),
                    `${target.label}: inserted escrow verification failed.`
                );
            }

            appliedReport = {
                targetCount: created.length,
                targetTotal: report.targetTotal,
                platformWallet: report.platformWallet,
                expectedLiabilityAfterRepair: report.expectedLiabilityAfterRepair,
                createdEscrows: created.map((escrow) => ({
                    id: toId(escrow._id),
                    job: toId(escrow.job),
                    client: toId(escrow.client),
                    artisan: toId(escrow.artisan),
                    amount: amount(escrow.amount),
                    reference: escrow.reference,
                    paymentStatus: escrow.paymentStatus,
                    escrowStatus: escrow.escrowStatus
                }))
            };
        });

        console.log("\nREPAIR TRANSACTION COMMITTED");
        console.log(JSON.stringify({
            mode: "APPLY",
            writesPerformed: true,
            writeSummary: "Created missing Escrow documents AND atomically incremented PlatformWallet escrow balance.",
            walletBalancesChanged: false,
            platformWalletChanged: true,
            transactionRecordsChanged: false,
            ...appliedReport
        }, null, 2));
    } finally {
        await session.endSession();
    }
}

main()
    .catch((error) => {
        console.error("\nREPAIR ABORTED");
        console.error(error.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        await mongoose.disconnect();
    });