
const mongoose = require("mongoose");

const priceOfferSchema = new mongoose.Schema(
    {
        application: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Application",
            required: true,
            index: true
        },

        conversation: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Conversation",
            required: true
        },

        // The customer or artisan who made this offer.
        proposedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },

        amount: {
            type: Number,
            required: true,
            min: 5000
        },

        status: {
            type: String,
            enum: [
                "pending",
                "accepted",
                "rejected",
                "superseded",
                "withdrawn"
            ],
            default: "pending"
        },

        // The person who responded to the offer.
        respondedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },

        respondedAt: {
            type: Date,
            default: null
        },

        // Links a counteroffer to the offer it replaces.
        supersedes: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "PriceOffer",
            default: null
        }
    },
    {
        timestamps: true
    }
);

// Efficiently retrieve an application's negotiation history.
priceOfferSchema.index({
    application: 1,
    createdAt: 1
});

// Only one pending offer may exist per application.
priceOfferSchema.index(
    { application: 1 },
    {
        unique: true,
        partialFilterExpression: {
            status: "pending"
        }
    }
);

module.exports = mongoose.model(
    "PriceOffer",
    priceOfferSchema
);
