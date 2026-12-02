const mongoose = require("mongoose");

const artisanProfileSchema = new mongoose.Schema(
    {
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            unique: true
        },
        profilePhoto: {
            publicId: {
                type: String,
                default: null
            },
            url: {
                type: String,
                default: null
            }
        },
        coverPhoto: {
            publicId: {
                type: String,
                default: null
            },
            url: {
                type: String,
                default: null
            }
        },

        skills: {
            type: [String],
            required: true,
            validate: {
                validator: (skills) => skills.length > 0,
                message: "At least one skill is required"
            }
        },

        yearsOfExperience: {
            type: Number,
            required: true,
            min: 0
        },

        bio: {
            type: String,
            trim: true
        },

        serviceAreas: {
            type: [String],
            default: []
        },

        serviceRadiusKm: {
            type: Number,
            default: 10,
            min: 1
        },
        serviceLocations: {
            type: [
                {
                    _id: false,
                    area: {
                        type: String,
                        required: true,
                        trim: true,
                        maxlength: 100
                    },
                    radiusKm: {
                        type: Number,
                        required: true,
                        min: 1,
                        max: 200
                    }
                }
            ],
            default: []
        },

        location: {
            type: {
                type: String,
                enum: ["Point"],
                required: true
            },

            coordinates: {
                type: [Number],
                required: true,
                validate: {
                    validator: (coordinates) =>
                        coordinates.length === 2,
                    message:
                        "Location must contain [longitude, latitude]"
                }
            }
        },

        ratingAverage: {
            type: Number,
            default: 0,
            min: 0,
            max: 5
        },

        totalJobsCompleted: {
            type: Number,
            default: 0,
            min: 0
        },

        totalReviews: {
            type: Number,
            default: 0,
            min: 0
        },

        tier: {
            type: String,
            enum: [
                "starter",
                "developing_professional",
                "professional",
                "elite"
            ],
            default: "starter",
            index: true
        },

        tierUpdatedAt: {
            type: Date,
            default: null
        },
        isPublic: {
            type: Boolean,
            default: false,
            index: true
        },
        portfolioMediaCount: {
            type: Number,
            default: 0,
            min: 0,
            max: 10
        },
    },
    {
        timestamps: true
    }
);

artisanProfileSchema.index({
    location: "2dsphere"
});

module.exports = mongoose.model(
    "ArtisanProfile",
    artisanProfileSchema
);