const mongoose = require("mongoose");

const workShowcaseMediaCleanupSchema = new mongoose.Schema(
    {
        publicId: {
            type: String,
            required: true,
            trim: true,
            unique: true
        },

        resourceType: {
            type: String,
            enum: ["image"],
            default: "image",
            required: true
        },

        status: {
            type: String,
            enum: ["pending", "processing", "completed"],
            default: "pending",
            required: true
        },

        attempts: {
            type: Number,
            default: 0,
            min: 0
        },

        nextAttemptAt: {
            type: Date,
            default: Date.now,
            required: true
        },

        lockExpiresAt: {
            type: Date,
            default: null
        },

        lockToken: {
            type: String,
            default: null
        },

        lastError: {
            type: String,
            default: null,
            maxlength: 2000
        },

        completedAt: {
            type: Date,
            default: null
        }
    },
    {
        timestamps: true
    }
);

workShowcaseMediaCleanupSchema.index({
    status: 1,
    nextAttemptAt: 1,
    createdAt: 1
});

workShowcaseMediaCleanupSchema.index({
    status: 1,
    lockExpiresAt: 1
});

module.exports = mongoose.model(
    "WorkShowcaseMediaCleanup",
    workShowcaseMediaCleanupSchema
);
