const mongoose = require("mongoose");

const notificationSchema = new mongoose.Schema(
    {
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true, // Fast queries for user-specific notifications
        },

        sender: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null, // Tracks who triggered the event
        },

        type: {
            type: String,
            enum: [
                "JOB_APPLICATION",
                "APPLICATION_ACCEPTED",
                "APPLICATION_REJECTED",
                "JOB_STARTED",
                "JOB_COMPLETED",
                "JOB_CONFIRMED",
                "JOB_REJECTED",
                "PAYMENT_RELEASED",
                "REVIEW_SUBMITTED",
                "WORK_SHOWCASE_CONSENT_REQUESTED",
                "WORK_SHOWCASE_CONSENT_APPROVED",
                "WORK_SHOWCASE_CONSENT_REJECTED",
                "WORK_SHOWCASE_CONSENT_WITHDRAWN",
            ],
            required: true,
        },

        title: {
            type: String,
            required: true,
        },

        message: {
            type: String,
            required: true,
        },

        job: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Job",
            default: null,
        },

        isRead: {
            type: Boolean,
            default: false,
            index: true, // Optimizes unread notification queries
        },

        readAt: {
            type: Date,
            default: null,
        },
    },
    {
        timestamps: true,
    }
);

// Compound index for fast queries when filtering user's unread notifications
notificationSchema.index({ user: 1, isRead: 1 });

module.exports = mongoose.model("Notification", notificationSchema);