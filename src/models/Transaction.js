const mongoose = require("mongoose");

const transactionSchema = new mongoose.Schema(
    {
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User"
        },

        type: {
            type: String,
            enum: [
                "wallet_fund",
                "withdrawal",
                "job_payment_escrow",
                "job_payment_release",
                "platform_fee",
                "escrow_refund",
                "escrow_funded",
                "withdrawal_refund"
            ],
            required: true
        },
        amount: {
            type: Number,
            required: true,
            min: 0,
            default: 0
        },

        reference: {
            type: String,
            required: true,
            unique: true
        },
        idempotencyKey: {
            type: String,
            trim: true,
            minlength: 8,
            maxlength: 128,
            default: undefined
        },

        requestHash: {
            type: String,
            default: undefined
        },
        status: {
            type: String,
            enum: [
                "pending",
                "successful",
                "failed",
                "requires_review"
            ],
            default: "pending"
        },

        description: {
            type: String,
            trim: true
        },

        job: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Job"
        },
        relatedTransaction: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Transaction",
            default: null
        },

        paystack: {
            transferCode: {
                type: String,
                default: null
            },
            transferId: {
                type: Number,
                default: null
            },
            recipientCode: {
                type: String,
                default: null
            },
            transferStatus: {
                type: String,
                enum: [
                    "pending",
                    "success",
                    "failed",
                    "reversed",
                    "otp",
                    "abandoned",
                    "blocked",
                    "rejected",
                    "received"
                ],
                default: null
            },
            lastWebhookAt: {
                type: Date,
                default: null
            },
            lastVerifiedAt: {
                type: Date,
                default: null
            }
        }

    },
    {
        timestamps: true
    }
);
transactionSchema.index(
    {
        user: 1,
        type: 1,
        idempotencyKey: 1
    },
    {
        unique: true,
        name: "user_1_type_1_idempotencyKey_1",
        partialFilterExpression: {
            idempotencyKey: { $type: "string" }
        }
    }
);

module.exports = mongoose.model("Transaction", transactionSchema);