
const mongoose = require("mongoose");

const verificationDocumentSchema = new mongoose.Schema(
    {
        publicId: {
            type: String,
            required: true
        },

        resourceType: {
            type: String,
            enum: ["image", "raw"],
            required: true
        },

        format: {
            type: String,
            required: true
        },

        mimeType: {
            type: String,
            enum: [
                "image/jpeg",
                "image/png",
                "image/webp",
                "application/pdf"
            ],
            required: true
        },

        size: {
            type: Number,
            required: true,
            min: 1
        },

        uploadedAt: {
            type: Date,
            default: Date.now
        }
    },
    {
        _id: false
    }
);

const verificationHistorySchema = new mongoose.Schema(
    {
        documentType: {
            type: String,
            enum: [
                "nin",
                "international_passport",
                "drivers_license",
                "voters_card"
            ],
            required: true
        },

        document: {
            type: verificationDocumentSchema,
            required: true
        },

        submittedAt: {
            type: Date,
            required: true
        },

        reviewedAt: {
            type: Date,
            default: null
        },

        reviewedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Admin",
            default: null
        },

        decision: {
            type: String,
            enum: ["pending", "approved", "rejected"],
            default: "pending"
        },

        rejectionReason: {
            type: String,
            trim: true,
            maxlength: 1000,
            default: null
        }
    }
);

const artisanVerificationSchema = new mongoose.Schema(
    {
        artisan: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            unique: true,
            index: true
        },

        status: {
            type: String,
            enum: [
                "not_submitted",
                "pending",
                "under_review",
                "approved",
                "rejected"
            ],
            default: "not_submitted",
            index: true
        },

        documentType: {
            type: String,
            enum: [
                "nin",
                "international_passport",
                "drivers_license",
                "voters_card"
            ],
            default: null
        },

        document: {
            type: verificationDocumentSchema,
            default: null
        },

        submittedAt: {
            type: Date,
            default: null
        },

        reviewedAt: {
            type: Date,
            default: null
        },

        reviewedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Admin",
            default: null
        },

        rejectionReason: {
            type: String,
            trim: true,
            maxlength: 1000,
            default: null
        },

        submissionHistory: {
            type: [verificationHistorySchema],
            default: []
        }
    },
    {
        timestamps: true
    }
);

module.exports = mongoose.model(
    "ArtisanVerification",
    artisanVerificationSchema
);
