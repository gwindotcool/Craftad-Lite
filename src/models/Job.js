
const mongoose = require('mongoose');
const travelConfirmationSchema = new mongoose.Schema(
    {
        confirmedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },
        confirmedAt: {
            type: Date,
            required: true
        },
        jobLocation: {
            type: String,
            required: true
        }
    },
    { _id: false }
);
const jobSchema = new mongoose.Schema({
    customer: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
    },

    title: {
        type: String,
        required: true,
        trim: true
    },

    description: {
        type: String,
        required: true,
        trim: true
    },

    category: {
        type: String,
        enum: [
            "electrician",
            "plumber",
            "carpenter",
            "mechanic",
            "welder",
            "painter",
            "cleaner"
        ],
        required: true,
    },

    // Optional customer budget guidance
    budget: {
        type: Number,
        min: 5000,
        default: null
    },

    // Set only after an offer has been explicitly accepted
    agreedPrice: {
        type: Number,
        min: 5000,
        default: null
    },

    // Uploaded files are stored externally.
    // MongoDB stores their metadata and storage references.
    media: [{
        url: {
            type: String,
            required: true
        },
        key: {
            type: String,
            required: true
        },
        mimeType: {
            type: String,
            required: true
        },
        size: {
            type: Number,
            required: true,
            min: 1
        },
        originalName: {
            type: String,
            required: true
        },
        uploadedAt: {
            type: Date,
            default: Date.now
        }
    }],

    location: {
        type: String,
        required: true,
        set: (v) => v.toLowerCase()
    },

    status: {
        type: String,
        enum: [
            "open",
            "assigned",
            "in_progress",
            "completed",
            "customer_confirmed",
            "paid"
        ],
        default: "open"
    },

    assignedArtisan: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "ArtisanProfile",
        default: null
    },
    travelConfirmation: {
        type: travelConfirmationSchema,
        default: null
    },
    applicationRevision: {
        type: Number,
        default: 0,
        min: 0
    },
    verifiedWork: {
        isVerified: {
            type: Boolean,
            default: false
        },
        verifiedAt: {
            type: Date,
            default: null
        },
        escrow: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Escrow",
            default: null
        },
        payoutTransaction: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Transaction",
            default: null
        }
    },

}, {
    timestamps: true,
    versionKey: false
});
jobSchema.index({
    assignedArtisan: 1,
    "verifiedWork.isVerified": 1
});

module.exports = mongoose.model("Job", jobSchema);
