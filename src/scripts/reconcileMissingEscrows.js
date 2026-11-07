require("dotenv").config();
const mongoose = require("mongoose");

const Job = require("../models/Job");
const User = require("../models/User");
const Application = require("../models/Application");
const ArtisanProfile = require("../models/ArtisanProfile");
const Wallet = require("../models/Wallet");
const PlatformWallet = require("../models/PlatformWallet");
const Escrow = require("../models/Escrow");
const Transaction = require("../models/Transaction");

const EXPECTED_DATABASE = "craftad_Lite_DB";

const TARGET_JOBS = [
    {
        label: "Kitchen sink",
        jobId: "6ada377388042a0753d2ff64",
        applicationId: "6ada7dc7841d7cea02be215e",
        customerId: "6ada36a988042a0753d2ff3d",
        artisanId: "6ad5456afe728ba2bf155626",
        transactionReference: "ESC-6929F48327AC",
        expectedAmount: 50000
    },
    {
        label: "Carpentry",
        jobId: "6ae63212dd4a447bfa4f3e0d",
        applicationId: "6ae6667f80acba256c117a8b",
        customerId: "6ada36a988042a0753d2ff3d",
        artisanId: "6ae633f6dd4a447bfa4f3e18",
        transactionReference: "ESC-E8DCD998A666",
        expectedAmount: 5000
    }
];

const id = (value) => value?.toString() || null;

// FIX: Forced integer coercion. Math.round kills rogue floating-point decimals.
const money = (value) => Math.round(Number(value || 0));

const addIssue = (issues, message) => {
    issues.push(message);
};

async function inspectJob(target) {
    const issues = [];

    // FIX: Try/Catch boundary. A malformed ID in TARGET_JOBS will no longer crash the script.
    try {
        const job = await Job.findById(target.jobId).lean();

        if (!job) {
            return {
                label: target.label,
                jobId: target.jobId,
                status: "BLOCKED",
                issues: ["Job does not exist."]
            };
        }

        const application = await Application.findById(target.applicationId).lean();
        const applicationsForJob = await Application.find({ job: target.jobId }).lean();
        const acceptedApplications = applicationsForJob.filter((item) => item.status === "accepted");
        const artisanProfile = await ArtisanProfile.findOne({ user: target.artisanId }).lean();
        const customer = await User.findById(target.customerId).select("_id role").lean();
        const artisan = await User.findById(target.artisanId).select("_id role").lean();
        const customerWallet = await Wallet.findOne({ user: target.customerId }).lean();

        // POTENTIAL BOTTLENECK: If a customer has millions of transactions, this array will OOM.
        // It's acceptable for scoped reconciliation, but dangerous for generalized scripts.
        const customerTransactions = await Transaction.find({ user: target.customerId }).sort({ createdAt: 1 }).lean();
        const artisanWallet = await Wallet.findOne({ user: target.artisanId }).lean();
        const transactions = await Transaction.find({ job: target.jobId }).sort({ createdAt: 1 }).lean();
        const artisanTransactions = await Transaction.find({ user: target.artisanId }).sort({ createdAt: 1 }).lean();

        const relevantArtisanTransactions = artisanTransactions.filter((tx) =>
            ["job_payment_release", "escrow_refund", "platform_fee", "withdrawal", "escrow_funded", "job_payment_escrow"].includes(tx.type)
        );

        const unlinkedArtisanPayoutCandidates = relevantArtisanTransactions.filter((tx) =>
            ["job_payment_release", "escrow_refund", "withdrawal"].includes(tx.type) && !tx.job
        );

        const originalPayment = transactions.filter((tx) => tx.reference === target.transactionReference);
        const existingEscrows = await Escrow.find({ job: target.jobId }).lean();

        // Integrity Checks
        if (id(job.customer) !== target.customerId) addIssue(issues, "Job customer does not match the expected customer.");
        if (!customer || customer.role !== "customer") addIssue(issues, "Expected customer account is missing or has the wrong role.");

        if (!application) {
            addIssue(issues, "Expected application does not exist.");
        } else {
            if (id(application.job) !== target.jobId) addIssue(issues, "Application belongs to a different job.");
            if (id(application.artisan) !== target.artisanId) addIssue(issues, "Application artisan does not match the expected artisan.");
            if (application.status !== "accepted") addIssue(issues, `Application status is ${application.status}, not accepted.`);
            if (money(application.proposedPrice) !== target.expectedAmount) addIssue(issues, "Application proposed price does not match the expected payment.");
        }

        if (acceptedApplications.length !== 1) addIssue(issues, `Expected exactly one accepted application; found ${acceptedApplications.length}.`);
        if (acceptedApplications.length === 1 && id(acceptedApplications[0]._id) !== target.applicationId) addIssue(issues, "The accepted application is not the expected application.");

        if (!artisan || artisan.role !== "artisan") addIssue(issues, "Expected artisan account is missing or has the wrong role.");

        if (!artisanProfile) {
            addIssue(issues, "Artisan profile does not exist.");
        } else {
            if (id(artisanProfile.user) !== target.artisanId) addIssue(issues, "Artisan profile belongs to a different user.");
            if (id(job.assignedArtisan) !== id(artisanProfile._id)) addIssue(issues, "Job assignedArtisan does not match the expected artisan profile.");
        }

        if (job.status !== "completed") addIssue(issues, `Job status is ${job.status}, not completed.`);
        if (money(job.agreedPrice) !== target.expectedAmount) addIssue(issues, "Job agreedPrice does not match the expected payment.");

        if (originalPayment.length !== 1) {
            addIssue(issues, `Expected exactly one transaction with the original reference; found ${originalPayment.length}.`);
        } else {
            const payment = originalPayment[0];
            if (id(payment.user) !== target.customerId) addIssue(issues, "Original payment transaction belongs to a different user.");
            if (id(payment.job) !== target.jobId) addIssue(issues, "Original payment transaction belongs to a different job.");
            if (payment.type !== "job_payment_escrow") addIssue(issues, `Original transaction type is ${payment.type}.`);
            if (payment.status !== "successful") addIssue(issues, `Original payment status is ${payment.status}.`);
            if (money(payment.amount) !== target.expectedAmount) addIssue(issues, "Original payment amount does not match the expected amount.");
        }

        const allowedOriginalTransaction = originalPayment.length === 1 && transactions.length === 1 && id(transactions[0]._id) === id(originalPayment[0]._id);
        if (!allowedOriginalTransaction) addIssue(issues, `Job has ${transactions.length} transaction(s); expected only its one original payment. Review all entries.`);

        const payoutRefundFeeTransactions = transactions.filter((tx) => ["job_payment_release", "escrow_refund", "platform_fee", "withdrawal"].includes(tx.type));
        if (payoutRefundFeeTransactions.length > 0) addIssue(issues, "Payout, refund, fee or withdrawal transaction exists for this job.");
        if (existingEscrows.length > 0) addIssue(issues, `Found ${existingEscrows.length} existing Escrow document(s). Do not create another.`);
        if (!customerWallet) addIssue(issues, "Customer wallet does not exist.");
        if (!artisanWallet) addIssue(issues, "Artisan wallet does not exist.");

        return {
            label: target.label,
            jobId: target.jobId,
            status: issues.length === 0 ? "SAFE_TO_REPAIR_REVIEW" : "BLOCKED",
            expectedAmount: target.expectedAmount,
            job: { title: job.title, status: job.status, customer: id(job.customer), assignedArtisan: id(job.assignedArtisan), agreedPrice: money(job.agreedPrice) },
            application: application ? { id: id(application._id), status: application.status, artisan: id(application.artisan), proposedPrice: money(application.proposedPrice) } : null,
            acceptedApplicationCount: acceptedApplications.length,
            artisanProfile: artisanProfile ? { id: id(artisanProfile._id), user: id(artisanProfile.user) } : null,
            customerWallet: customerWallet ? { balance: money(customerWallet.balance), currency: customerWallet.currency } : null,
            customerTransactionCount: customerTransactions.length,
            customerTransactionHistory: customerTransactions.map((tx) => ({ id: id(tx._id), reference: tx.reference, type: tx.type, status: tx.status, amount: money(tx.amount), job: id(tx.job), description: tx.description || null, createdAt: tx.createdAt })),
            artisanWallet: artisanWallet ? { balance: money(artisanWallet.balance), currency: artisanWallet.currency } : null,
            originalPayment: originalPayment.map((tx) => ({ id: id(tx._id), reference: tx.reference, type: tx.type, status: tx.status, amount: money(tx.amount), user: id(tx.user), job: id(tx.job), createdAt: tx.createdAt })),
            allJobTransactions: transactions.map((tx) => ({ id: id(tx._id), reference: tx.reference, type: tx.type, status: tx.status, amount: money(tx.amount), user: id(tx.user), job: id(tx.job), description: tx.description || null, createdAt: tx.createdAt })),
            artisanTransactionCount: artisanTransactions.length,
            artisanTransactionHistory: artisanTransactions.map((tx) => ({ id: id(tx._id), reference: tx.reference, type: tx.type, status: tx.status, amount: money(tx.amount), job: id(tx.job), createdAt: tx.createdAt })),
            unlinkedArtisanPayoutCandidates: unlinkedArtisanPayoutCandidates.map((tx) => ({ id: id(tx._id), reference: tx.reference, type: tx.type, status: tx.status, amount: money(tx.amount), createdAt: tx.createdAt })),
            payoutRefundFeeTransactions: payoutRefundFeeTransactions.map((tx) => ({ reference: tx.reference, type: tx.type, status: tx.status, amount: money(tx.amount) })),
            existingEscrowCount: existingEscrows.length,
            issues
        };
    } catch (error) {
        return {
            label: target.label,
            jobId: target.jobId,
            status: "BLOCKED",
            issues: [`Fatal execution error in inspection boundary: ${error.message}`]
        };
    }
}

async function main() {
    if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is missing. Check your environment configuration.");

    console.log("\nCRAFTAD MISSING ESCROW RECONCILIATION");
    console.log("Mode: READ-ONLY DRY RUN");
    console.log("No database writes will be performed.\n");

    await mongoose.connect(process.env.MONGODB_URI);
    const actualDatabase = mongoose.connection.db.databaseName;
    console.log(`Connected database: ${actualDatabase}`);

    if (actualDatabase !== EXPECTED_DATABASE) {
        throw new Error(`Wrong database. Expected "${EXPECTED_DATABASE}", connected to "${actualDatabase}".`);
    }

    const results = [];
    for (const target of TARGET_JOBS) {
        console.log(`Inspecting ${target.label}...`);
        results.push(await inspectJob(target));
    }

    const platformWallet = await PlatformWallet.findOne({ key: "main" }).lean();

    const globalTransactionSummary = await Transaction.aggregate([
        { $group: { _id: { type: "$type", status: "$status" }, count: { $sum: 1 }, totalAmount: { $sum: "$amount" } } },
        { $sort: { "_id.type": 1, "_id.status": 1 } }
    ]);

    const targetJobObjectIds = TARGET_JOBS.map((target) => new mongoose.Types.ObjectId(target.jobId));
    const targetReferences = TARGET_JOBS.map((target) => target.transactionReference);

    // FIX: Extract exactly which users are involved in this target list so we don't scan the whole DB
    const targetUserIds = [
        ...new Set(TARGET_JOBS.flatMap(t => [t.customerId, t.artisanId]))
    ].map(id => new mongoose.Types.ObjectId(id));

    const targetIdentifiers = [...TARGET_JOBS.map((target) => target.jobId), ...targetReferences];
    const descriptionPatterns = [
        ...targetIdentifiers.map((value) => new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i")),
        /release/i, /refund/i, /payout/i, /withdrawal/i, /escrow/i
    ];

    const globallyMatchedTransactions = await Transaction.find({
        $or: [{ job: { $in: targetJobObjectIds } }, { reference: { $in: targetReferences } }]
    }).sort({ createdAt: 1 }).lean();

    // FIX: Scoped Regex Search. By adding the `user: { $in: targetUserIds }` clause,
    // MongoDB uses the B-Tree index on `user` FIRST, filtering out 99.9% of the table
    // before applying the slow regex filter. No more OOM locks.
    const descriptionActivityCandidates = await Transaction.find({
        user: { $in: targetUserIds },
        description: { $in: descriptionPatterns }
    }).sort({ createdAt: 1 }).lean();

    const globalEscrowSummary = await Escrow.aggregate([
        { $group: { _id: "$escrowStatus", count: { $sum: 1 }, totalAmount: { $sum: "$amount" } } },
        { $sort: { _id: 1 } }
    ]);

    const allEscrows = await Escrow.find({ escrowStatus: { $in: ["HELD", "DISPUTED"] } }).select("amount escrowStatus job reference").lean();
    const activeEscrowLiability = allEscrows.reduce((total, escrow) => total + money(escrow.amount), 0);
    const targetPaymentTotal = TARGET_JOBS.reduce((total, target) => total + target.expectedAmount, 0);
    const platformEscrowBalance = money(platformWallet?.escrowBalance);

    const report = {
        generatedAt: new Date().toISOString(),
        mode: "READ_ONLY_DRY_RUN",
        database: actualDatabase,
        writesPerformed: false,
        targetPaymentTotal,
        platformWallet: platformWallet ? { key: platformWallet.key, balance: money(platformWallet.balance), escrowBalance: platformEscrowBalance, totalFees: money(platformWallet.totalFees) } : null,
        activeEscrowDocuments: allEscrows.length,
        activeEscrowLiability,
        // FIX: The catastrophic syntax error is fixed. It is now a valid mathematical operation.
        platformEscrowDifference: platformEscrowBalance - activeEscrowLiability,
        globalTransactionSummary: globalTransactionSummary.map((item) => ({ type: item._id.type, status: item._id.status, count: item.count, totalAmount: money(item.totalAmount) })),
        globallyMatchedTransactionCount: globallyMatchedTransactions.length,
        globallyMatchedTransactions: globallyMatchedTransactions.map((tx) => ({ id: id(tx._id), reference: tx.reference, type: tx.type, status: tx.status, amount: money(tx.amount), user: id(tx.user), job: id(tx.job), description: tx.description || null, createdAt: tx.createdAt })),
        descriptionActivityCandidateCount: descriptionActivityCandidates.length,
        descriptionActivityCandidates: descriptionActivityCandidates.map((tx) => ({ id: id(tx._id), reference: tx.reference, type: tx.type, status: tx.status, amount: money(tx.amount), user: id(tx.user), job: id(tx.job), description: tx.description || null, createdAt: tx.createdAt })),
        globalEscrowSummary: globalEscrowSummary.map((item) => ({ escrowStatus: item._id, count: item.count, totalAmount: money(item.totalAmount) })),
        targetJobs: results,
        overallStatus: results.every((result) => result.status === "SAFE_TO_REPAIR_REVIEW") ? "ALL_TARGETS_PASSED_LOCAL_CHECKS_REQUIRES_MANUAL_APPROVAL" : "REVIEW_REQUIRED"
    };

    if (!platformWallet) {
        report.overallStatus = "REVIEW_REQUIRED";
        report.platformWalletIssue = "Main PlatformWallet document does not exist.";
    }

    if (platformEscrowBalance < targetPaymentTotal) {
        report.overallStatus = "REVIEW_REQUIRED";
        report.platformWalletIssue = "Platform escrow balance is lower than the combined target payment amount.";
    }

    console.log("\n========== RECONCILIATION REPORT ==========\n");
    console.log(JSON.stringify(report, null, 2));
    console.log("\n========== END OF REPORT ==========\n");
}

main()
    .catch((error) => {
        console.error("\nRECONCILIATION ABORTED:");
        console.error(error.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        await mongoose.disconnect();
    });