
const mongoose = require("mongoose");
const { Schema } = mongoose;

const ApplicationSchema = new Schema({
    artisan: {
        type: Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },

    job: {
        type: Schema.Types.ObjectId,
        ref: 'Job',
        required: true
    },

    message: {
        type: String,
        required: true,
        trim: true
    },

    // Artisan's original price when applying.
    // This must not change during negotiation.
    proposedPrice: {
        type: Number,
        min: 5000,
        default: null
    },

    // Latest explicitly accepted negotiation price.
    // Null means no price agreement exists yet.
    agreedPrice: {
        type: Number,
        min: 5000,
        default: null
    },

    // Reference to the latest accepted offer.
    currentOffer: {
        type: Schema.Types.ObjectId,
        ref: 'PriceOffer',
        default: null
    },

    status: {
        type: String,
        enum: [
            "pending",
            "negotiating",
            "price_agreed",
            "accepted",
            "rejected",
            "withdrawn"
        ],
        default: "pending"
    }

}, {
    timestamps: true
});

// Prevent the same artisan from applying to the same job twice.
ApplicationSchema.index(
    { artisan: 1, job: 1 },
    { unique: true }
);

module.exports = mongoose.model(
    "Application",
    ApplicationSchema
);
