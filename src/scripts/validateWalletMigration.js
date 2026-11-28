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
function toKobo(amount) {
    if (
        typeof amount !== "number" ||
        !Number.isFinite(amount) ||
        amount < 0
    ) {
        return null;
    }

    const scaledAmount = amount * 100;
    const roundedAmount = Math.round(scaledAmount);

    if (
        !Number.isSafeInteger(roundedAmount) ||
        Math.abs(scaledAmount - roundedAmount) > 0.0000001
    ) {
        return null;
    }

    return roundedAmount;
}

exports.runValidation = async () => {
    try {
        console.log("Starting production-grade migration validation...");
        await connectDB();

        // STATE MANAGEMENT
        // Storing 100,000 user IDs and balances takes ~5-10MB of RAM. Completely safe.
        const validUsers = new Set();
        const seenWalletOwners = new Set();
        const ledger = new Map(); // userId -> { expectedBalance, actualBalance, walletId }
        const seenTransactionRefs = new Set();
        const seenEscrowRefs = new Set();

        const findings = {
            wallets: {
                missingOwner: initializeFinding(),
                orphanedOwner: initializeFinding(),
                duplicateOwner: initializeFinding(),
                invalidBalance: initializeFinding(), // Flags non-integers (must use Kobo/lowest denomination)
                negativeBalance: initializeFinding(),
                unsupportedCurrency: initializeFinding(),
            },
            transactions: {
                missingReference: initializeFinding(),
                duplicateReference: initializeFinding(),
                missingOwner: initializeFinding(),
                nonCanonicalPlatformFeeOwner: initializeFinding(),
                orphanedOwner: initializeFinding(),
                invalidAmount: initializeFinding(),
                invalidType: initializeFinding(),
                invalidStatus: initializeFinding(),
                invalidTransferStatus: initializeFinding(),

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
            ledger.set(user._id.toString(), {
                expectedBalanceKobo: 0,
                actualBalanceKobo: null,
                walletId: null
            });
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
                recordFinding(findings.wallets, "orphanedOwner", {
                    walletId,
                    userId
                });
                continue;
            }

// A user must have exactly one wallet.
            if (seenWalletOwners.has(userId)) {
                recordFinding(findings.wallets, "duplicateOwner", {
                    walletId,
                    userId
                });

                // Multiple wallets make this user's actual balance ambiguous.
                // Do not reconcile this user against whichever wallet happens
                // to appear last in the database cursor.
                const userLedger = ledger.get(userId);

                if (userLedger) {
                    userLedger.actualBalanceKobo = null;
                    userLedger.walletId = null;
                }

                continue;
            }

            seenWalletOwners.add(userId);

// Wallet balances are stored in naira and may contain two decimal places.
            const balanceKobo = toKobo(wallet.balance);

            if (typeof wallet.balance === "number" && wallet.balance < 0) {
                recordFinding(findings.wallets, "negativeBalance", {
                    walletId,
                    balance: wallet.balance
                });
            } else if (balanceKobo === null) {
                recordFinding(findings.wallets, "invalidBalance", {
                    walletId,
                    balance: wallet.balance
                });
            }

            if (wallet.currency !== "NGN") {
                recordFinding(findings.wallets, "unsupportedCurrency", {
                    walletId,
                    currency: wallet.currency
                });
            }

// Store the actual wallet balance for reconciliation.
            const userLedger = ledger.get(userId);

            if (userLedger) {
                userLedger.actualBalanceKobo = balanceKobo;
                userLedger.walletId = walletId;
            }        }

        // ==================================================
        // 3. STREAM TRANSACTIONS (Single Pass + Ledger Math)
        // ==================================================
        console.log("Validating transactions and computing ledger...");

        const validTypes = new Set([
            "wallet_fund",
            "withdrawal",
            "job_payment_escrow",
            "job_payment_release",
            "platform_fee",
            "escrow_refund",
            "escrow_funded",
            "withdrawal_refund"
        ]);

        const validStatuses = new Set([
            "pending",
            "successful",
            "failed",
            "requires_review"
        ]);

        const validTransferStatuses = new Set([
            "pending",
            "success",
            "failed",
            "reversed",
            "otp",
            "abandoned",
            "blocked",
            "rejected",
            "received"
        ]);

        const transactionCursor = Transaction.find().cursor();
        for await (const tx of transactionCursor) {
            const txId = tx._id.toString();
            const userId = tx.user ? tx.user.toString() : null;

            // Integrity Checks
            if (!tx.reference) {
                recordFinding(findings.transactions, "missingReference", {txId});
            } else if (seenTransactionRefs.has(tx.reference)) {
                recordFinding(findings.transactions, "duplicateReference", {txId, reference: tx.reference});
            } else {
                seenTransactionRefs.add(tx.reference);
            }

            if (!validTypes.has(tx.type)) recordFinding(findings.transactions, "invalidType", {txId, type: tx.type});
            if (!validStatuses.has(tx.status)) {
                recordFinding(findings.transactions, "invalidStatus", {
                    txId,
                    status: tx.status
                });
            }

            const transferStatus = tx.paystack?.transferStatus;

            if (
                transferStatus !== null &&
                transferStatus !== undefined &&
                !validTransferStatuses.has(transferStatus)
            ) {
                recordFinding(
                    findings.transactions,
                    "invalidTransferStatus",
                    {
                        txId,
                        transferStatus
                    }
                );
            }
            const amountKobo = toKobo(tx.amount);

            if (amountKobo === null) {
                recordFinding(findings.transactions, "invalidAmount", {
                    txId,
                    amount: tx.amount
                });
            }
            // Ownership Checks
// Platform fees belong to the platform, not an individual user.
            if (tx.type === "platform_fee") {
                if (userId) {
                    if (!validUsers.has(userId)) {
                        recordFinding(
                            findings.transactions,
                            "orphanedOwner",
                            {txId, userId, type: tx.type}
                        );
                    } else {
                        // Historical records may still have a customer owner.
                        // Flag them for review without treating them as wallet debits.
                        recordFinding(
                            findings.transactions,
                            "nonCanonicalPlatformFeeOwner",
                            {txId, userId, reference: tx.reference}
                        );
                    }
                }
            } else if (!userId) {
                recordFinding(findings.transactions, "missingOwner", {txId});
            } else if (!validUsers.has(userId)) {
                recordFinding(findings.transactions, "orphanedOwner", {txId, userId});
            }
            // LEDGER COMPUTATION
// Withdrawals debit the wallet when requested, not when completed.
// Other wallet movements are counted only when successful.
// Platform fees are handled separately in PlatformWallet.

            if (
                userId &&
                validUsers.has(userId) &&
                amountKobo !== null
            ) {
                const userLedger = ledger.get(userId);

                if (tx.type === "withdrawal") {
                    // Pending, processing, successful, failed and reversed
                    // withdrawals all represent the original wallet debit.
                    userLedger.expectedBalanceKobo -= amountKobo;
                } else if (tx.status === "successful") {
                    switch (tx.type) {
                        case "wallet_fund":
                        case "job_payment_release":
                        case "escrow_refund":
                        case "withdrawal_refund":
                            userLedger.expectedBalanceKobo += amountKobo;
                            break;

                        case "job_payment_escrow":
                            userLedger.expectedBalanceKobo -= amountKobo;
                            break;

                        case "platform_fee":
                        case "escrow_funded":
                            // These do not create additional user-wallet movements.
                            break;
                    }
                }
            }
        }

        // ==================================================
// 4. LEDGER RECONCILIATION
// ==================================================
        console.log("Reconciling ledger...");

        for (const [userId, record] of ledger.entries()) {
            // Skip users who have no wallet yet.
            if (!record.walletId) continue;

            // Do not reconcile an invalid wallet balance.
            if (record.actualBalanceKobo === null) continue;

            if (record.expectedBalanceKobo !== record.actualBalanceKobo) {
                recordFinding(findings.ledger, "mismatches", {
                    userId,
                    walletId: record.walletId,
                    expected: record.expectedBalanceKobo / 100,
                    actual: record.actualBalanceKobo / 100,
                    variance:
                        (record.actualBalanceKobo - record.expectedBalanceKobo) / 100
                });
            }
        }

        console.log(`\n=== VALIDATION REPORT ===`);
        console.log(`Ledger Mismatches: ${findings.ledger.mismatches.count}`);
        console.log(`Transactions with Invalid/Float Amounts: ${findings.transactions.invalidAmount.count}`);
        console.log(`Transactions with Invalid Status: ${findings.transactions.invalidStatus.count}`);
        console.log(`Transactions with Invalid Paystack Transfer Status: ${findings.transactions.invalidTransferStatus.count}`);
        console.log(`Duplicate Transaction Refs: ${findings.transactions.duplicateReference.count}`);

        console.log(
            `Platform Fees with Non-Canonical Owners: ${findings.transactions.nonCanonicalPlatformFeeOwner.count}`
        );

        console.log(`Wallets with Orphaned Users: ${findings.wallets.orphanedOwner.count}`);
        console.log(`(Review returned 'findings' object for sample IDs)`);
        console.log(`Wallets with Duplicate Owners: ${findings.wallets.duplicateOwner.count}`);

        return findings;

    } catch (error) {
        console.error("Fatal error during validation stream:", error);
        throw error;
    }
};