const mongoose = require("mongoose");

const stagedMediaSchema = new mongoose.Schema(
    {
        assetId: {
            type: String,
            required: true,
            trim: true
        },
        publicId: {
            type: String,
            required: true,
            trim: true
        },
        resourceType: {
            type: String,
            enum: ["image"],
            default: "image",
            required: true
        },
        format: {
            type: String,
            enum: ["jpg", "jpeg", "png", "webp"],
            required: true
        },
        mimeType: {
            type: String,
            enum: ["image/jpeg", "image/png", "image/webp"],
            required: true
        },
        size: {
            type: Number,
            required: true,
            min: 1,
            max: 5 * 1024 * 1024
        },
        sha256: {
            type: String,
            required: true,
            match: /^[a-f0-9]{64}$/i
        }
    },
    { _id: false }
);

const consentHistorySchema = new mongoose.Schema(
    {
        version: {
            type: Number,
            required: true,
            min: 1
        },
        descriptionSnapshot: {
            type: String,
            required: true
        },
        mediaAssetIds: {
            type: [String],
            required: true
        },
        mediaHashes: {
            type: [String],
            required: true,
            validate: {
                validator: (hashes) =>
                    hashes.every((hash) => /^[a-f0-9]{64}$/i.test(hash)),
                message: "Invalid media hash in consent history"
            }
        },
        decision: {
            type: String,
            enum: ["approved", "rejected", "withdrawn"],
            required: true
        },
        decidedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },
        decidedAt: {
            type: Date,
            required: true
        },
        reason: {
            type: String,
            maxlength: 1000,
            default: null
        }
    },
    { _id: false }
);

const consentSnapshotSchema = new mongoose.Schema(
    {
        version: {
            type: Number,
            required: true,
            min: 1
        },
        description: {
            type: String,
            required: true
        },
        mediaAssetIds: {
            type: [String],
            required: true
        },
        mediaHashes: {
            type: [String],
            required: true,
            validate: {
                validator: (hashes) =>
                    hashes.every((hash) => /^[a-f0-9]{64}$/i.test(hash)),
                message: "Invalid media hash in consent snapshot"
            }
        },
        requestedAt: {
            type: Date,
            required: true
        }
    },
    { _id: false }
);

const workShowcaseSchema = new mongoose.Schema(
    {
        job: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Job",
            required: true,
            immutable: true
        },
        customer: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            immutable: true
        },
        artisan: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            immutable: true
        },
        artisanProfile: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "ArtisanProfile",
            required: true,
            immutable: true
        },
        description: {
            type: String,
            required: true,
            trim: true,
            minlength: 10,
            maxlength: 2000
        },
        stagedMedia: {
            type: [stagedMediaSchema],
            default: [],
            validate: {
                validator: (media) => media.length <= 10,
                message: "A showcase cannot contain more than 10 images"
            }
        },
        status: {
            type: String,
            enum: [
                "draft",
                "pending_consent",
                "published",
                "rejected",
                "withdrawn"
            ],
            default: "draft",
            required: true
        },
        version: {
            type: Number,
            default: 1,
            min: 1,
            required: true
        },
        consentRequestedAt: {
            type: Date,
            default: null
        },
        consentSnapshot: {
            type: consentSnapshotSchema,
            default: null
        },
        consentHistory: {
            type: [consentHistorySchema],
            default: []
        },
        publishedAt: {
            type: Date,
            default: null
        },
        withdrawnAt: {
            type: Date,
            default: null
        }
    },
    {
        timestamps: true
    }
);



// A job can have only one Work Showcase.
workShowcaseSchema.index(
    { job: 1 },
    { unique: true, name: "work_showcase_job_unique" }
);

// Supports the artisan's private showcase dashboard.
workShowcaseSchema.index(
    { artisan: 1, status: 1, updatedAt: -1 },
    { name: "work_showcase_artisan_status" }
);

// Supports public showcase discovery.
workShowcaseSchema.index(
    { artisan: 1, status: 1, publishedAt: -1 },
    { name: "work_showcase_publication" }
);

// Supports the customer's pending consent requests.
workShowcaseSchema.index(
    { customer: 1, status: 1, consentRequestedAt: -1 },
    { name: "work_showcase_customer_consent" }
);

module.exports =
    mongoose.models.WorkShowcase ||
    mongoose.model("WorkShowcase", workShowcaseSchema);