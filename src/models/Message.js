
const mongoose = require("mongoose");

const messageSchema = new mongoose.Schema(
    {
        conversation: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Conversation",
            required: true,
            index: true
        },

        job: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Job",
            required: true,
            index: true
        },

        sender: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },

        recipient: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },

        // text = ordinary chat message
        // price_offer = structured negotiation message
        type: {
            type: String,
            enum: ["text", "price_offer"],
            default: "text"
        },

        text: {
            type: String,
            trim: true,
            default: ""
        },

        // Used only when type is price_offer.
        priceOffer: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "PriceOffer",
            default: null
        },

        isRead: {
            type: Boolean,
            default: false
        }
    },
    {
        timestamps: true
    }
);

// Efficiently retrieve messages in chronological order.
messageSchema.index({ conversation: 1, createdAt: 1 });

module.exports = mongoose.model("Message", messageSchema);
