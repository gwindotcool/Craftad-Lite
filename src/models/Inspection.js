
const mongoose = require("mongoose");

const inspectionSchema = new mongoose.Schema(
    {
        application: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Application",
            required: true,
        },

        job: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Job",
            required: true
        },

        customer: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },

        artisan: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },

        requestedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },

        status: {
            type: String,
            enum: [
                "requested",
                "accepted",
                "declined",
                "scheduled",
                "completed",
                "cancelled"
            ],
            default: "requested"
        },

        proposedDate: {
            type: Date,
            default: null
        },
        proposedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },
        dateProposalStatus: {
            type: String,
            enum: ["pending", "accepted", "declined"],
            default: null
        },

        scheduledDate: {
            type: Date,
            default: null
        },

        fee: {
            type: Number,
            min: 0,
            default: null
        },

        costBearer: {
            type: String,
            enum: ["customer", "artisan", "none"],
            default: null
        },

        paymentStatus: {
            type: String,
            enum: ["not_required", "pending", "paid", "refunded"],
            default: "not_required"
        },
        paymentReference: {
            type: String,
            trim: true,
            default: null
        },

        paidAt: {
            type: Date,
            default: null
        },

        refundedAt: {
            type: Date,
            default: null
        },

        location: {
            type: String,
            trim: true,
            default: ""
        },

        notes: {
            type: String,
            trim: true,
            default: ""
        },

        completedAt: {
            type: Date,
            default: null
        },
        cancelledBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },

        cancelledAt: {
            type: Date,
            default: null
        },

        cancellationReason: {
            type: String,
            trim: true,
            default: ""
        }
    },
    {
        timestamps: true,
        versionKey: false
    }
);

inspectionSchema.index({
    application: 1,
    createdAt: -1
});
inspectionSchema.index(
    { application: 1 },
    {
        unique: true,
        partialFilterExpression: {
            status: {
                $in: ["requested", "accepted", "scheduled"]
            }
        }
    }
);

inspectionSchema.pre("validate", function () {
    // A scheduled inspection must have an agreed date.
    if (this.status === "scheduled" && !this.scheduledDate) {
        this.invalidate(
            "scheduledDate",
            "A scheduled inspection must have an agreed date."
        );
    }
    // Date proposal validation.
    const hasProposedDate = Boolean(this.proposedDate);
    const hasProposer = Boolean(this.proposedBy);
    const hasScheduledDate = Boolean(this.scheduledDate);

// No proposal should exist before someone proposes a date.
    if (this.dateProposalStatus === null) {
        if (hasProposedDate || hasProposer || hasScheduledDate) {
            this.invalidate(
                "dateProposalStatus",
                "Date proposal and scheduling details cannot exist without a proposal status."
            );
        }
    }

// A pending proposal requires an accepted inspection request.
    if (this.dateProposalStatus === "pending") {
        if (!["accepted", "cancelled"].includes(this.status)) {
            this.invalidate(
                "status",
                "A date can only be proposed for an accepted inspection."
            );
        }

        if (!hasProposedDate || !hasProposer) {
            this.invalidate(
                "proposedDate",
                "A pending date proposal must have a proposed date and proposer."
            );
        }

        if (hasScheduledDate) {
            this.invalidate(
                "scheduledDate",
                "A pending date proposal cannot already have a scheduled date."
            );
        }
    }

// An accepted date proposal must result in a scheduled inspection.
    if (this.dateProposalStatus === "accepted") {
        if (!["scheduled", "completed", "cancelled"].includes(this.status)) {
            this.invalidate(
                "status",
                "An accepted date proposal must have a scheduled or completed inspection."
            );
        }

        if (!hasProposedDate || !hasProposer || !hasScheduledDate) {
            this.invalidate(
                "scheduledDate",
                "An accepted date proposal must retain its proposed date, proposer and scheduled date."
            );
        }

        if (
            hasProposedDate &&
            hasScheduledDate &&
            this.proposedDate.getTime() !== this.scheduledDate.getTime()
        ) {
            this.invalidate(
                "scheduledDate",
                "The scheduled date must match the accepted proposed date."
            );
        }
    }

// A declined date proposal must leave the inspection accepted.
    if (this.dateProposalStatus === "declined") {
        if (!["accepted", "cancelled"].includes(this.status)) {
            this.invalidate(
                "status",
                "A declined date proposal must leave the inspection accepted."
            );
        }

        if (!hasProposedDate || !hasProposer) {
            this.invalidate(
                "proposedDate",
                "A declined date proposal must retain its proposed date and proposer."
            );
        }

        if (hasScheduledDate) {
            this.invalidate(
                "scheduledDate",
                "A declined date proposal cannot have a scheduled date."
            );
        }
    }

    // A customer-paid inspection must have a positive fee.
    if (this.fee > 0) {
        if (this.costBearer !== "customer") {
            this.invalidate(
                "costBearer",
                "A paid inspection fee must be borne by the customer."
            );
        }

        if (!["pending", "paid", "refunded"].includes(this.paymentStatus)) {
            this.invalidate(
                "paymentStatus",
                "A customer-paid inspection must have a valid payment status."
            );
        }
    }
// A paid inspection must have payment evidence.
    if (this.paymentStatus === "paid") {
        if (!this.paymentReference) {
            this.invalidate(
                "paymentReference",
                "A paid inspection must have a payment reference."
            );
        }

        if (!this.paidAt) {
            this.invalidate(
                "paidAt",
                "A paid inspection must have a payment timestamp."
            );
        }

        if (this.refundedAt) {
            this.invalidate(
                "refundedAt",
                "A paid inspection cannot have a refund timestamp."
            );
        }
    }


// A refunded inspection must retain its original payment evidence
// and include a refund timestamp.
    if (this.paymentStatus === "refunded") {
        if (!this.paymentReference) {
            this.invalidate(
                "paymentReference",
                "A refunded inspection must retain its payment reference."
            );
        }

        if (!this.paidAt) {
            this.invalidate(
                "paidAt",
                "A refunded inspection must retain its original payment timestamp."
            );
        }

        if (!this.refundedAt) {
            this.invalidate(
                "refundedAt",
                "A refunded inspection must have a refund timestamp."
            );
        }
    }

// Pending payments must not contain payment confirmation details.
    if (this.paymentStatus === "pending") {
        if (this.paidAt || this.refundedAt) {
            this.invalidate(
                "paymentStatus",
                "A pending inspection payment cannot have payment or refund timestamps."
            );
        }
        if (this.paymentReference) {
            this.invalidate(
                "paymentReference",
                "A pending inspection payment cannot have a confirmed payment reference."
            );
        }
    }
    // Inspections that do not require payment must not contain payment evidence.
    if (this.paymentStatus === "not_required") {
        if (this.paymentReference || this.paidAt || this.refundedAt) {
            this.invalidate(
                "paymentStatus",
                "An inspection that does not require payment cannot contain payment or refund evidence."
            );
        }
    }

    // No customer charge when the artisan absorbs the cost
    // or when the inspection is completely free.
    if (this.fee === 0) {
        if (!["artisan", "none"].includes(this.costBearer)) {
            this.invalidate(
                "costBearer",
                "A zero-fee inspection must be borne by the artisan or marked free."
            );
        }

        if (this.paymentStatus !== "not_required") {
            this.invalidate(
                "paymentStatus",
                "No customer payment is required for a zero-fee inspection."
            );
        }

        if (this.paymentReference || this.paidAt || this.refundedAt) {
            this.invalidate(
                "paymentStatus",
                "A zero-fee inspection cannot contain payment or refund evidence."
            );
        }
    }

    // An inspection without an agreed fee must not have a cost bearer.
    if (this.fee == null && this.costBearer !== null) {
        this.invalidate(
            "costBearer",
            "A cost bearer cannot be assigned before the inspection fee is agreed."
        );
    }

    if (this.fee == null && this.paymentStatus !== "not_required") {
        this.invalidate(
            "paymentStatus",
            "Payment cannot be required before an inspection fee is agreed."
        );
    }

    // Completed inspections must have a completion timestamp.
    if (this.status === "completed" && !this.completedAt) {
        this.invalidate(
            "completedAt",
            "A completed inspection must have a completion timestamp."
        );
    }
    // Cancellation details must match the inspection status.
    if (this.status === "cancelled") {
        if (!this.cancelledBy) {
            this.invalidate(
                "cancelledBy",
                "A cancelled inspection must record who cancelled it."
            );
        }

        if (!this.cancelledAt) {
            this.invalidate(
                "cancelledAt",
                "A cancelled inspection must have a cancellation timestamp."
            );
        }
    } else {
        if (this.cancelledBy || this.cancelledAt || this.cancellationReason) {
            this.invalidate(
                "status",
                "Cancellation details can only exist on a cancelled inspection."
            );
        }
    }
});


module.exports = mongoose.model("Inspection", inspectionSchema);
