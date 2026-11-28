
const mongoose = require("mongoose");

const artisanMediaSchema = new mongoose.Schema(
    {
        artisan: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },

        publicId: {
            type: String,
            required: true,
            unique: true
        },

        url: {
            type: String,
            required: true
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
            min: 1
        },

        caption: {
            type: String,
            trim: true,
            maxlength: 300,
            default: ""
        },

        position: {
            type: Number,
            min: 0,
            default: 0
        },

        uploadedAt: {
            type: Date,
            default: Date.now
        }
    },
    {
        timestamps: true
    }
);

artisanMediaSchema.index({
    artisan: 1,
    position: 1,
    uploadedAt: -1
});

module.exports = mongoose.model("ArtisanMedia", artisanMediaSchema);
