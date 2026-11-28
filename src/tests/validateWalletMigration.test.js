
jest.mock("../config/database", () => jest.fn());

jest.mock("../models/User", () => ({
    find: jest.fn()
}));

jest.mock("../models/Wallet", () => ({
    find: jest.fn()
}));

jest.mock("../models/Transaction", () => ({
    find: jest.fn()
}));

jest.mock("../models/Escrow", () => ({}));

const connectDB = require("../config/database");
const User = require("../models/User");
const Wallet = require("../models/Wallet");
const Transaction = require("../models/Transaction");

const {
    runValidation
} = require("../scripts/validateWalletMigration");

// Simulates the async cursor returned by Mongoose.
function createCursor(records) {
    return {
        async *[Symbol.asyncIterator]() {
            for (const record of records) {
                yield record;
            }
        }
    };
}

function configureDatabase({
                               users = [],
                               wallets = [],
                               transactions = []
                           }) {
    User.find.mockReturnValue({
        select: jest.fn().mockReturnValue({
            cursor: () => createCursor(users)
        })
    });

    Wallet.find.mockReturnValue({
        cursor: () => createCursor(wallets)
    });

    Transaction.find.mockReturnValue({
        cursor: () => createCursor(transactions)
    });
}

function createUser(id = "user-1") {
    return { _id: id };
}

function createWallet(balance, userId = "user-1") {
    return {
        _id: `wallet-${userId}`,
        user: userId,
        balance,
        currency: "NGN"
    };
}

function createTransaction({
                               id,
                               userId = "user-1",
                               type,
                               amount,
                               status = "successful",
                               paystack
                           }) {
    return {
        _id: id,
        user: userId,
        type,
        amount,
        status,
        reference: `REF-${id}`,
        ...(paystack !== undefined ? { paystack } : {})
    };
}

describe("Wallet migration validator", () => {
    beforeEach(() => {
        jest.clearAllMocks();

        connectDB.mockResolvedValue(undefined);

        jest.spyOn(console, "log").mockImplementation(() => {});
        jest.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test("accepts valid decimal naira amounts and reconciles accurately", async () => {
        configureDatabase({
            users: [createUser()],
            wallets: [createWallet(5250.50)],
            transactions: [
                createTransaction({
                    id: "fund-1",
                    type: "wallet_fund",
                    amount: 5000
                }),
                createTransaction({
                    id: "release-1",
                    type: "job_payment_release",
                    amount: 250.50
                })
            ]
        });

        const findings = await runValidation();

        expect(findings.transactions.invalidAmount.count).toBe(0);
        expect(findings.wallets.invalidBalance.count).toBe(0);
        expect(findings.ledger.mismatches.count).toBe(0);
    });
    test("detects duplicate wallets belonging to the same user", async () => {
        configureDatabase({
            users: [createUser()],
            wallets: [
                createWallet(5000, "user-1"),
                {
                    _id: "wallet-user-1-duplicate",
                    user: "user-1",
                    balance: 3000,
                    currency: "NGN"
                }
            ],
            transactions: [
                createTransaction({
                    id: "duplicate-wallet-fund",
                    type: "wallet_fund",
                    amount: 5000
                })
            ]
        });

        const findings = await runValidation();

        expect(findings.wallets.duplicateOwner.count).toBe(1);

        // Reconciliation must not choose either wallet arbitrarily.
        expect(findings.ledger.mismatches.count).toBe(0);
    });
    test("counts pending and requires_review withdrawals as wallet debits", async () => {
        configureDatabase({
            users: [createUser()],
            wallets: [createWallet(6000)],
            transactions: [
                createTransaction({
                    id: "fund-2",
                    type: "wallet_fund",
                    amount: 10000
                }),
                createTransaction({
                    id: "withdrawal-pending",
                    type: "withdrawal",
                    amount: 2500,
                    status: "pending"
                }),
                createTransaction({
                    id: "withdrawal-review",
                    type: "withdrawal",
                    amount: 1500,
                    status: "requires_review"
                })
            ]
        });

        const findings = await runValidation();

        expect(findings.ledger.mismatches.count).toBe(0);
    });

    test("reconciles a failed withdrawal and its successful refund", async () => {
        configureDatabase({
            users: [createUser()],
            wallets: [createWallet(10000)],
            transactions: [
                createTransaction({
                    id: "fund-3",
                    type: "wallet_fund",
                    amount: 10000
                }),
                createTransaction({
                    id: "withdrawal-failed",
                    type: "withdrawal",
                    amount: 2500,
                    status: "failed"
                }),
                createTransaction({
                    id: "withdrawal-refund",
                    type: "withdrawal_refund",
                    amount: 2500
                })
            ]
        });

        const findings = await runValidation();

        expect(findings.ledger.mismatches.count).toBe(0);
    });

    test("accounts for escrow debits, artisan releases and escrow refunds", async () => {
        configureDatabase({
            users: [createUser()],
            wallets: [createWallet(9500)],
            transactions: [
                createTransaction({
                    id: "fund-4",
                    type: "wallet_fund",
                    amount: 10000
                }),
                createTransaction({
                    id: "escrow-debit",
                    type: "job_payment_escrow",
                    amount: 3000
                }),
                createTransaction({
                    id: "artisan-release",
                    type: "job_payment_release",
                    amount: 2000
                }),
                createTransaction({
                    id: "escrow-refund",
                    type: "escrow_refund",
                    amount: 500
                })
            ]
        });

        const findings = await runValidation();

        expect(findings.ledger.mismatches.count).toBe(0);
    });

    test("flags invalid decimal precision and excludes it from ledger calculations", async () => {
        configureDatabase({
            users: [createUser()],
            wallets: [createWallet(1000)],
            transactions: [
                createTransaction({
                    id: "invalid-fund",
                    type: "wallet_fund",
                    amount: 1000.001
                })
            ]
        });

        const findings = await runValidation();

        expect(findings.transactions.invalidAmount.count).toBe(1);

        // The invalid transaction cannot establish a valid expected balance.
        // The actual wallet balance therefore produces a reconciliation finding.
        expect(findings.ledger.mismatches.count).toBe(1);
    });
    test("rejects invalid transaction statuses", async () => {
        configureDatabase({
            users: [createUser()],
            wallets: [createWallet(0)],
            transactions: [
                createTransaction({
                    id: "invalid-status",
                    type: "escrow_funded",
                    amount: 0,
                    status: "processing"
                })
            ]
        });

        const findings = await runValidation();

        expect(findings.transactions.invalidStatus.count).toBe(1);
        expect(findings.transactions.invalidTransferStatus.count).toBe(0);
    });

    test("rejects invalid Paystack transfer statuses", async () => {
        configureDatabase({
            users: [createUser()],
            wallets: [createWallet(0)],
            transactions: [
                createTransaction({
                    id: "invalid-transfer-status",
                    type: "escrow_funded",
                    amount: 0,
                    status: "successful",
                    paystack: {
                        transferStatus: "completed"
                    }
                })
            ]
        });

        const findings = await runValidation();

        expect(findings.transactions.invalidStatus.count).toBe(0);
        expect(findings.transactions.invalidTransferStatus.count).toBe(1);
        expect(
            findings.transactions.invalidTransferStatus.samples[0].transferStatus
        ).toBe("completed");
    });

    test("allows null or missing Paystack transfer statuses", async () => {
        configureDatabase({
            users: [createUser()],
            wallets: [createWallet(0)],
            transactions: [
                createTransaction({
                    id: "null-transfer-status",
                    type: "escrow_funded",
                    amount: 0,
                    paystack: {
                        transferStatus: null
                    }
                }),
                createTransaction({
                    id: "missing-transfer-status",
                    type: "escrow_funded",
                    amount: 0
                })
            ]
        });

        const findings = await runValidation();

        expect(findings.transactions.invalidTransferStatus.count).toBe(0);
    });
    test("does not connect to a real database", async () => {
        configureDatabase({
            users: [],
            wallets: [],
            transactions: []
        });

        await runValidation();

        // connectDB is a Jest mock, not the real database connection.
        expect(connectDB).toHaveBeenCalledTimes(1);
    });
});
