
const Transaction = require("../models/Transaction");
const User = require("../models/User");
const {refundWithdrawal} = require("../services/withdrawalRefundService");


const TRANSACTION_TYPES = [
    "wallet_fund",
    "withdrawal",
    "job_payment_escrow",
    "job_payment_release",
    "platform_fee",
    "escrow_refund",
    "escrow_funded",
    "withdrawal_refund"
];

const TRANSACTION_STATUSES = [
    "pending",
    "successful",
    "failed",
    "requires_review"
];

const WITHDRAWAL_STATUSES = [
    "pending",
    "successful",
    "failed",
    "requires_review"
];

const escapeRegex = (value) =>
    value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const parsePagination = (query) => {
    const page = Number.parseInt(query.page, 10) || 1;
    const requestedLimit = Number.parseInt(query.limit, 10) || 20;

    if (page < 1 || requestedLimit < 1) {
        return null;
    }

    return {
        page,
        limit: Math.min(requestedLimit, 100),
        skip: (page - 1) * Math.min(requestedLimit, 100)
    };
};

const buildSearchFilter = async (search) => {
    if (!search) return null;

    const regex = new RegExp(escapeRegex(search), "i");

    const matchingUserIds = await User.find({
        $or: [
            { fullName: regex },
            { email: regex }
        ]
    }).distinct("_id");

    return {
        $or: [
            { reference: regex },
            { description: regex },
            { user: { $in: matchingUserIds } }
        ]
    };
};

// @desc    Get paginated marketplace transactions
// @route   GET /api/admin/transactions
const getAllTransactions = async (req, res) => {
    try {
        const pagination = parsePagination(req.query);

        if (!pagination) {
            return res.status(400).json({
                success: false,
                message: "Page and limit must be positive integers."
            });
        }

        const { page, limit, skip } = pagination;
        const filter = {};

        if (req.query.type) {
            if (!TRANSACTION_TYPES.includes(req.query.type)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid transaction type."
                });
            }

            filter.type = req.query.type;
        }

        if (req.query.status) {
            if (!TRANSACTION_STATUSES.includes(req.query.status)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid transaction status."
                });
            }

            filter.status = req.query.status;
        }

        const search = typeof req.query.search === "string"
            ? req.query.search.trim().slice(0, 100)
            : "";

        const searchFilter = await buildSearchFilter(search);

        if (searchFilter) {
            Object.assign(filter, searchFilter);
        }

        const [transactions, total] = await Promise.all([
            Transaction.find(filter)
                .select("user type amount reference status description createdAt updatedAt")
                .populate("user", "fullName email role")
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),
            Transaction.countDocuments(filter)
        ]);

        return res.status(200).json({
            success: true,
            count: total,
            transactions,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit)
            }
        });
    } catch (error) {
        console.error("Admin transaction listing error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve transactions."
        });
    }
};

// @desc    Get paginated withdrawal transactions
// @route   GET /api/admin/transactions/withdrawals
const getWithdrawalTransactions = async (req, res) => {
    try {
        const pagination = parsePagination(req.query);

        if (!pagination) {
            return res.status(400).json({
                success: false,
                message: "Page and limit must be positive integers."
            });
        }

        const { page, limit, skip } = pagination;
        const filter = { type: "withdrawal" };

        if (req.query.status) {
            if (!WITHDRAWAL_STATUSES.includes(req.query.status)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid withdrawal status."
                });
            }

            filter.status = req.query.status;
        }

        const search = typeof req.query.search === "string"
            ? req.query.search.trim().slice(0, 100)
            : "";

        const searchFilter = await buildSearchFilter(search);

        if (searchFilter) {
            Object.assign(filter, searchFilter);
        }

        const [transactions, total] = await Promise.all([
            Transaction.find(filter)
                .select(
                    "user type amount reference status description createdAt updatedAt paystack.transferStatus paystack.lastWebhookAt"
                )
                .populate("user", "fullName email role")
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),
            Transaction.countDocuments(filter)
        ]);

        return res.status(200).json({
            success: true,
            count: total,
            withdrawals: transactions,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit)
            }
        });
    } catch (error) {
        console.error("Admin withdrawal listing error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve withdrawals."
        });
    }
};
// @desc    Reconcile a flagged withdrawal against Paystack
// @route   POST /api/admin/transactions/withdrawals/:reference/reconcile
// @access  Super admin only
const reconcileWithdrawal = async (req, res) => {
    try {
        const { reference } = req.params;

        if (
            typeof reference !== "string" ||
            !reference.trim() ||
            reference.length > 100
        ) {
            return res.status(400).json({
                success: false,
                message: "A valid withdrawal reference is required."
            });
        }

        const withdrawal = await Transaction.findOne({
            reference: reference.trim(),
            type: "withdrawal"
        });

        if (!withdrawal) {
            return res.status(404).json({
                success: false,
                message: "Withdrawal transaction not found."
            });
        }

        const reconcilableStatuses = ["pending", "requires_review"];

        if (!reconcilableStatuses.includes(withdrawal.status)) {
            if (
                withdrawal.status === "successful" &&
                withdrawal.paystack?.transferStatus === "success"
            ) {
                return res.status(200).json({
                    success: true,
                    alreadyResolved: true,
                    status: "successful",
                    message: "This withdrawal has already been confirmed."
                });
            }

            if (
                withdrawal.status === "failed" &&
                ["failed", "reversed"].includes(
                    withdrawal.paystack?.transferStatus
                )
            ) {
                return res.status(200).json({
                    success: true,
                    alreadyResolved: true,
                    status: "failed",
                    message: "This withdrawal has already been refunded."
                });
            }

            return res.status(409).json({
                success: false,
                message:
                    "Only pending or review-required withdrawals can be reconciled."
            });
        }

        const secretKey = process.env.PAYSTACK_SECRET_KEY;

        if (!secretKey) {
            return res.status(503).json({
                success: false,
                message: "Paystack verification is currently unavailable."
            });
        }

        // Ask Paystack for the authoritative transfer state.
        let paystackResponse;
        let paystackData;

        try {
            paystackResponse = await fetch(
                `https://api.paystack.co/transfer/verify/${encodeURIComponent(
                    withdrawal.reference
                )}`,
                {
                    method: "GET",
                    headers: {
                        Authorization: `Bearer ${secretKey}`
                    }
                }
            );

            paystackData = await paystackResponse.json();
            console.log("[Admin Withdrawal] Paystack verification completed:", {
                reference: withdrawal.reference,
                httpStatus: paystackResponse.status
            });
        } catch (error) {
            console.error(
                `[Admin Withdrawal] Paystack verification failed for ${reference}:`,
                error.message
            );

            const reviewUpdate = await Transaction.updateOne(
                {
                    _id: withdrawal._id,
                    type: "withdrawal",
                    status: { $in: reconcilableStatuses }
                },
                {
                    $set: {
                        status: "requires_review",
                        "paystack.lastVerifiedAt": new Date()
                    }
                }
            );

            if (reviewUpdate.modifiedCount !== 1) {
                return res.status(409).json({
                    success: false,
                    message:
                        "The withdrawal changed while it was being reconciled. Refresh and check its latest status."
                });
            }

            return res.status(502).json({
                success: false,
                status: "requires_review",
                message:
                    "Could not verify this transfer with Paystack. The withdrawal has been moved to review. No wallet changes were made."
            });
        }
        if (
            !paystackResponse.ok ||
            paystackData?.status !== true ||
            !paystackData.data
        ) {
            console.error("[Admin Withdrawal] Paystack verification details:", {
                reference: withdrawal.reference,
                httpStatus: paystackResponse.status,
                paystackStatus: paystackData?.status,
                paystackMessage: paystackData?.message,
                hasData: Boolean(paystackData?.data)
            });

            // A failed lookup is not proof that the transfer failed.
            // Preserve the withdrawal for investigation without refunding.
            const reviewUpdate = await Transaction.updateOne(
                {
                    _id: withdrawal._id,
                    type: "withdrawal",
                    status: { $in: reconcilableStatuses }
                },
                {
                    $set: {
                        status: "requires_review",
                        "paystack.lastVerifiedAt": new Date()
                    }
                }
            );

            if (reviewUpdate.modifiedCount !== 1) {
                return res.status(409).json({
                    success: false,
                    message:
                        "The withdrawal changed while it was being reconciled. Refresh and check its latest status."
                });
            }

            return res.status(502).json({
                success: false,
                status: "requires_review",
                message:
                    "Paystack could not confirm this transfer. The withdrawal has been moved to review. No wallet changes were made."
            });
        }

        const transfer = paystackData.data;

        const transferStatus = String(
            transfer.status || ""
        ).toLowerCase();

        const expectedAmountInKobo = Number(withdrawal.amount) * 100;

        const isValidTransfer =
            transfer.reference === withdrawal.reference &&
            Number.isSafeInteger(transfer.amount) &&
            transfer.amount > 0 &&
            Number.isSafeInteger(expectedAmountInKobo) &&
            expectedAmountInKobo > 0 &&
            transfer.amount === expectedAmountInKobo &&
            transfer.currency === "NGN";

        if (!isValidTransfer) {
            console.error(
                "[Admin Withdrawal] Paystack transfer verification mismatch:",
                {
                    referenceMatches:
                        transfer.reference === withdrawal.reference,
                    amountMatches:
                        transfer.amount === expectedAmountInKobo,
                    currencyMatches:
                        transfer.currency === "NGN"
                }
            );

            return res.status(409).json({
                success: false,
                message:
                    "Paystack returned transfer details that do not match this withdrawal. No wallet changes were made."
            });
        }

        const verifiedAt = new Date();

        const transferUpdates = {
            "paystack.transferStatus": transferStatus,
            "paystack.lastVerifiedAt": verifiedAt
        };

        if (typeof transfer.transfer_code === "string") {
            transferUpdates["paystack.transferCode"] =
                transfer.transfer_code;
        }

        if (Number.isSafeInteger(transfer.id)) {
            transferUpdates["paystack.transferId"] = transfer.id;
        }

        // SUCCESS: confirm the original reserved withdrawal.
        // Do not credit or debit the wallet again.
        if (transferStatus === "success") {
            const updated = await Transaction.findOneAndUpdate(
                {
                    _id: withdrawal._id,
                    type: "withdrawal",
                    status: { $in: reconcilableStatuses }
                },
                {
                    $set: {
                        ...transferUpdates,
                        status: "successful"
                    }
                },
                {
                    new: true
                }
            );

            if (!updated) {
                const latest = await Transaction.findById(
                    withdrawal._id
                ).lean();

                if (
                    latest?.status === "successful" &&
                    latest?.paystack?.transferStatus === "success"
                ) {
                    return res.status(200).json({
                        success: true,
                        alreadyResolved: true,
                        status: "successful",
                        message:
                            "This withdrawal has already been confirmed."
                    });
                }

                return res.status(409).json({
                    success: false,
                    message:
                        "The withdrawal changed while it was being reconciled. Refresh and check its latest status."
                });
            }

            return res.status(200).json({
                success: true,
                reconciled: true,
                status: "successful",
                message:
                    "Paystack confirmed the transfer. The withdrawal has been marked successful."
            });
        }

        // FAILED OR REVERSED: restore the reserved funds exactly once.
        if (
            transferStatus === "failed" ||
            transferStatus === "reversed"
        ) {
            const refundResult = await refundWithdrawal({
                reference: withdrawal.reference,
                transferStatus,
                amount: transfer.amount,
                currency: transfer.currency,
                source: "admin_reconciliation"
            });

            if (refundResult.refunded) {
                return res.status(200).json({
                    success: true,
                    reconciled: true,
                    refunded: true,
                    status: "failed",
                    refundReference: refundResult.refundReference,
                    amount: refundResult.amount,
                    message:
                        `Paystack confirmed the ${transferStatus} transfer. The withdrawal funds have been returned to the wallet.`
                });
            }

            if (refundResult.duplicate) {
                return res.status(200).json({
                    success: true,
                    alreadyResolved: true,
                    status: "failed",
                    refundReference: refundResult.refundReference,
                    message:
                        "This withdrawal has already been refunded."
                });
            }

            return res.status(409).json({
                success: false,
                message:
                    "The transfer was verified, but the refund was not applied. The transaction requires further investigation.",
                details: refundResult
            });
        }

        // PENDING, OTP, ABANDONED, BLOCKED, etc. are not treated
        // as proof of successful settlement or a refundable failure.
        const knownStatuses = [
            "pending",
            "otp",
            "abandoned",
            "blocked",
            "rejected",
            "received"
        ];

        const isKnownStatus = knownStatuses.includes(transferStatus);

        // A non-final Paystack response must never release or refund funds.
        // Move pending withdrawals into requires_review so an admin can
        // monitor and verify them again later.
        const reviewUpdate = await Transaction.updateOne(
            {
                _id: withdrawal._id,
                type: "withdrawal",
                status: { $in: reconcilableStatuses }
            },
            {
                $set: {
                    ...transferUpdates,
                    status: "requires_review"
                }
            }
        );

        if (reviewUpdate.modifiedCount !== 1) {
            return res.status(409).json({
                success: false,
                message:
                    "The withdrawal changed while it was being reconciled. Refresh and check its latest status."
            });
        }

        if (isKnownStatus) {
            return res.status(200).json({
                success: true,
                reconciled: false,
                status: "requires_review",
                providerStatus: transferStatus,
                message:
                    `Paystack currently reports "${transferStatus}". No wallet changes were made. This withdrawal remains under review.`
            });
        }

        return res.status(200).json({
            success: true,
            reconciled: false,
            status: "requires_review",
            providerStatus: transferStatus || "unknown",
            message:
                "Paystack returned a transfer status that requires manual investigation. No wallet changes were made."
        });

    } catch (error) {
        console.error("Admin withdrawal reconciliation error:", error);

        return res.status(error.statusCode || 500).json({
            success: false,
            message:
                error.message ||
                "Unable to reconcile this withdrawal."
        });
    }
};
module.exports = {
    getAllTransactions,
    getWithdrawalTransactions,
    reconcileWithdrawal
};
