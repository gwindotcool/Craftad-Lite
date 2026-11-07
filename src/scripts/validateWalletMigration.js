// src/scripts/validateWalletMigration.js
require("dotenv").config();
const connectDB = require("../config/database");

const Wallet = require("../models/Wallet");
const Transaction = require("../models/Transaction");
const Escrow = require("../models/Escrow");
const User = require("../models/User");

// Hard limit for storing error IDs to prevent OOM on massively corrupted databases
const ERROR_SAMPLE_LIMIT = 100;

function recordFinding(findingsObj, category, data) {
    findingsObj[category].count++;
    if (findingsObj[category].samples.length < ERROR_SAMPLE_LIMIT) {
        findingsObj[category].samples.push(data);
    }
}

function initializeFinding() {
    return { count: 0, samples: [] };
}

exports.runValidation = async () => {
    try {
        console.log("Starting production-grade migration validation...");
        await connectDB();

        // STATE MANAGEMENT
        // Storing 100,000 user IDs and balances takes ~5-10MB of RAM. Completely safe.
        const validUsers = new Set();
        const ledger = new Map(); // userId -> { expectedBalance, actualBalance, walletId }
        const seenTransactionRefs = new Set();
        const seenEscrowRefs = new Set();

        const findings = {
            wallets: {
                missingOwner: initializeFinding(),
                orphanedOwner: initializeFinding(),
                invalidBalance: initializeFinding(), // Flags non-integers (must use Kobo/lowest denomination)
                negativeBalance: initializeFinding(),
                unsupportedCurrency: initializeFinding(),
            },
            transactions: {
                missingReference: initializeFinding(),
                duplicateReference: initializeFinding(),
                missingOwner: initializeFinding(),
                orphanedOwner: initializeFinding(),
                invalidAmount: initializeFinding(),
                invalidType: initializeFinding(),
                invalidStatus: initializeFinding(),
            },
            escrows: {
                integrityErrors: initializeFinding(), // Simplified for the example
            },
            ledger: {
                mismatches: initializeFinding()
            }
        };

        // ==================================================
        // 1. CACHE VALID USERS (Fast, low memory footprint)
        // ==================================================
        console.log("Caching valid users...");
        const userCursor = User.find().select("_id").cursor();
        for await (const user of userCursor) {
            validUsers.add(user._id.toString());
            // Initialize ledger baseline
            ledger.set(user._id.toString(), { expectedBalance: 0, actualBalance: 0, walletId: null });
        }
        console.log(`Cached ${validUsers.size} users.`);

        // ==================================================
        // 2. STREAM WALLETS (Single Pass)
        // ==================================================
        console.log("Validating wallets...");
        const walletCursor = Wallet.find().cursor();
        for await (const wallet of walletCursor) {
            const walletId = wallet._id.toString();
            const userId = wallet.user ? wallet.user.toString() : null;

            if (!userId) {
                recordFinding(findings.wallets, "missingOwner", { walletId });
                continue;
            }
            if (!validUsers.has(userId)) {
                recordFinding(findings.wallets, "orphanedOwner", { walletId, userId });
                continue;
            }

            // Financial math check: Ensure balances are strictly integers (e.g., Kobo)
            if (typeof wallet.balance !== "number" || !Number.isInteger(wallet.balance)) {
                recordFinding(findings.wallets, "invalidBalance", { walletId, balance: wallet.balance });
            } else if (wallet.balance < 0) {
                recordFinding(findings.wallets, "negativeBalance", { walletId, balance: wallet.balance });
            }

            if (wallet.currency !== "NGN") {
                recordFinding(findings.wallets, "unsupportedCurrency", { walletId, currency: wallet.currency });
            }

            // Record actual balance for Phase 4 Reconciliation
            const userLedger = ledger.get(userId);
            if (userLedger) {
                userLedger.actualBalance = wallet.balance || 0;
                userLedger.walletId = walletId;
            }
        }

        // ==================================================
        // 3. STREAM TRANSACTIONS (Single Pass + Ledger Math)
        // ==================================================
        console.log("Validating transactions and computing ledger...");

        const validTypes = new Set(["wallet_fund", "withdrawal", "job_payment_escrow", "job_payment_release", "platform_fee", "escrow_refund", "escrow_funded"]);
        const validStatuses = new Set(["pending", "successful", "failed"]);

        const transactionCursor = Transaction.find().cursor();
        for await (const tx of transactionCursor) {
            const txId = tx._id.toString();
            const userId = tx.user ? tx.user.toString() : null;

            // Integrity Checks
            if (!tx.reference) {
                recordFinding(findings.transactions, "missingReference", { txId });
            } else if (seenTransactionRefs.has(tx.reference)) {
                recordFinding(findings.transactions, "duplicateReference", { txId, reference: tx.reference });
            } else {
                seenTransactionRefs.add(tx.reference);
            }

            if (!validTypes.has(tx.type)) recordFinding(findings.transactions, "invalidType", { txId, type: tx.type });
            if (!validStatuses.has(tx.status)) recordFinding(findings.transactions, "invalidStatus", { txId, status: tx.status });

            if (typeof tx.amount !== "number" || !Number.isInteger(tx.amount) || tx.amount < 0) {
                recordFinding(findings.transactions, "invalidAmount", { txId, amount: tx.amount });
            }

            // Ownership Checks
            if (!userId) {
                recordFinding(findings.transactions, "missingOwner", { txId });
            } else if (!validUsers.has(userId)) {
                recordFinding(findings.transactions, "orphanedOwner", { txId, userId });
            }

            // LEDGER COMPUTATION (Only successful transactions impact the live balance)
            if (tx.status === "successful" && validUsers.has(userId) && Number.isInteger(tx.amount)) {
                const userLedger = ledger.get(userId);

                // Adjust based on cash flow direction. 
                // Double check your specific business logic for these types.
                switch (tx.type) {
                    case "wallet_fund":
                    case "job_payment_release":
                    case "escrow_refund":
                        userLedger.expectedBalance += tx.amount;
                        break;
                    case "withdrawal":
                    case "job_payment_escrow":
                    case "platform_fee":
                        userLedger.expectedBalance -= tx.amount;
                        break;
                }
            }
        }

        // ==================================================
        // 4. LEDGER RECONCILIATION
        // ==================================================
        console.log("Reconciling ledger...");
        let totalMismatches = 0;

        for (const [userId, record] of ledger.entries()) {
            // Skip users who have no wallet yet
            if (!record.walletId) continue;

            if (record.expectedBalance !== record.actualBalance) {
                totalMismatches++;
                recordFinding(findings.ledger, "mismatches", {
                    userId,
                    walletId: record.walletId,
                    expected: record.expectedBalance,
                    actual: record.actualBalance,
                    variance: record.actualBalance - record.expectedBalance
                });
            }
        }

        console.log(`\n=== VALIDATION REPORT ===`);
        console.log(`Ledger Mismatches: ${findings.ledger.mismatches.count}`);
        console.log(`Transactions with Invalid/Float Amounts: ${findings.transactions.invalidAmount.count}`);
        console.log(`Duplicate Transaction Refs: ${findings.transactions.duplicateReference.count}`);
        console.log(`Wallets with Orphaned Users: ${findings.wallets.orphanedOwner.count}`);
        console.log(`(Review returned 'findings' object for sample IDs)`);

        return findings;

    } catch (error) {
        console.error("Fatal error during validation stream:", error);
        throw error;
    }
};