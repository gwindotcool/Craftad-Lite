const mongoose = require('mongoose')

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
    budget: {
        type: Number,
        required: true,
        min: 5000,
    },
    agreedPrice: {
        type: Number,
        min: 5000,
        default: 5000,
    },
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

},{ timestamps: true, versionKey: false },);

module.exports = mongoose.model(
    "Job",
    jobSchema
);