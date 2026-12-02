
const mongoose = require("mongoose");

const User = require("../models/User");
const ArtisanProfile = require("../models/ArtisanProfile");
const ArtisanMedia = require("../models/ArtisanMedia");
const Review = require("../models/Review");
const Job = require("../models/Job");
const ArtisanVerification = require("../models/ArtisanVerification");

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const PUBLIC_REVIEW_LIMIT = 10;
const PUBLIC_PORTFOLIO_PREVIEW_LIMIT = 3;

const getPagination = (page, limit) => {
    const parsedPage = Math.max(
        DEFAULT_PAGE,
        Number.parseInt(page, 10) || DEFAULT_PAGE
    );

    const parsedLimit = Math.min(
        MAX_LIMIT,
        Math.max(
            1,
            Number.parseInt(limit, 10) || DEFAULT_LIMIT
        )
    );

    return {
        page: parsedPage,
        limit: parsedLimit,
        skip: (parsedPage - 1) * parsedLimit
    };
};

// Only return fields intended for public consumption.
const serializePortfolioMedia = (media) => ({
    id: media._id,
    url: media.url,
    caption: media.caption || "",
    position: media.position,
    uploadedAt: media.uploadedAt
});

const serializePublicReview = (review) => ({
    id: review._id,
    rating: review.rating,
    comment: review.comment || "",
    createdAt: review.createdAt,
    reviewer: "Customer"
});

// Build actual performance metrics from source records.
const getVerifiedJobCounts = async (profileIds) => {
    if (!profileIds.length) {
        return new Map();
    }

    const results = await Job.aggregate([
        {
            $match: {
                assignedArtisan: { $in: profileIds },
                "verifiedWork.isVerified": true,
                "verifiedWork.escrow": { $ne: null },
                "verifiedWork.payoutTransaction": { $ne: null }
            }
        },
        {
            $group: {
                _id: "$assignedArtisan",
                totalJobsCompleted: { $sum: 1 }
            }
        }
    ]);

    return new Map(
        results.map((item) => [
            item._id.toString(),
            item.totalJobsCompleted
        ])
    );
};

const getReviewMetrics = async (artisanUserIds) => {
    if (!artisanUserIds.length) {
        return new Map();
    }

    const results = await Review.aggregate([
        {
            $match: {
                artisan: { $in: artisanUserIds }
            }
        },
        {
            $group: {
                _id: "$artisan",
                totalReviews: { $sum: 1 },
                ratingAverage: { $avg: "$rating" }
            }
        }
    ]);

    return new Map(
        results.map((item) => [
            item._id.toString(),
            {
                totalReviews: item.totalReviews,
                ratingAverage:
                    Math.round(item.ratingAverage * 100) / 100
            }
        ])
    );
};

const buildPublicArtisanSummary = ({
         profile,
         user,
         totalJobsCompleted,
         reviewMetrics,
         portfolio = [],
         isIdentityVerified = false
    }) => ({
    artisanId: user._id,
    displayName: user.fullName,
    profilePhoto: profile.profilePhoto?.url
        ? { url: profile.profilePhoto.url }
        : null,
    skills: profile.skills,
    yearsOfExperience: profile.yearsOfExperience,
    bio: profile.bio || "",

    serviceLocations:
        Array.isArray(profile.serviceLocations) &&
        profile.serviceLocations.length > 0
            ? profile.serviceLocations.map(item => ({
                area: item.area,
                radiusKm: item.radiusKm
            }))
            : (profile.serviceAreas || []).map(area => ({
                area,
                radiusKm: profile.serviceRadiusKm || 10
            })),

// Temporary compatibility fields for older frontend consumers.
    serviceAreas: profile.serviceAreas || [],
    serviceRadiusKm: profile.serviceRadiusKm || 10,

    ratingAverage: reviewMetrics.ratingAverage || 0,
    totalReviews: reviewMetrics.totalReviews || 0,
    totalJobsCompleted,
    tier: profile.tier,
    isIdentityVerified,
    portfolio
});

// GET /api/artisans/public
exports.getPublicArtisans = async ({
         page,
         limit,
         skill,
         area
    } = {}) => {
    const pagination = getPagination(page, limit);

    // Build filters for public profile discovery.
    const profileFilter = {
        isPublic: true
    };

    if (typeof skill === "string" && skill.trim()) {
        profileFilter.skills = {
            $regex: skill.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
            $options: "i"
        };
    }

    if (typeof area === "string" && area.trim()) {
        const escapedArea = area.trim().replace(
            /[.*+?^${}()|[\]\\]/g,
            "\\$&"
        );

        profileFilter.$or = [
            {
                "serviceLocations.area": {
                    $regex: escapedArea,
                    $options: "i"
                }
            },
            {
                serviceAreas: {
                    $regex: escapedArea,
                    $options: "i"
                }
            }
        ];
    }
// Calculate the marketplace-wide average rating.
// This deliberately ignores the current skill and area filters.
    const marketplaceRatingResult = await Review.aggregate([
        {
            $lookup: {
                from: ArtisanProfile.collection.name,
                localField: "artisan",
                foreignField: "user",
                as: "artisanProfile"
            }
        },
        {
            $unwind: "$artisanProfile"
        },
        {
            $match: {
                "artisanProfile.isPublic": true
            }
        },
        {
            $lookup: {
                from: User.collection.name,
                localField: "artisanProfile.user",
                foreignField: "_id",
                as: "artisanUser"
            }
        },
        {
            $unwind: "$artisanUser"
        },
        {
            $match: {
                "artisanUser.role": "artisan",
                "artisanUser.isActive": true
            }
        },
        {
            $group: {
                _id: null,
                marketplaceAverage: {
                    $avg: "$rating"
                }
            }
        }
    ]);

    const marketplaceAverageRating =
        marketplaceRatingResult[0]?.marketplaceAverage || 0;

    // Calculate real performance metrics before sorting and pagination.
    const discoveryResults = await ArtisanProfile.aggregate([
        {
            $match: profileFilter
        },

        // Only include profiles belonging to active artisan accounts.
        {
            $lookup: {
                from: User.collection.name,
                localField: "user",
                foreignField: "_id",
                as: "user"
            }
        },
        {
            $unwind: "$user"
        },
        {
            $match: {
                "user.role": "artisan",
                "user.isActive": true
            }
        },

        // Count genuine verified completed jobs.
        {
            $lookup: {
                from: Job.collection.name,
                let: {
                    profileId: "$_id"
                },
                pipeline: [
                    {
                        $match: {
                            $expr: {
                                $eq: [
                                    "$assignedArtisan",
                                    "$$profileId"
                                ]
                            },
                            "verifiedWork.isVerified": true,
                            "verifiedWork.escrow": {
                                $ne: null
                            },
                            "verifiedWork.payoutTransaction": {
                                $ne: null
                            }
                        }
                    },
                    {
                        $count: "total"
                    }
                ],
                as: "verifiedJobs"
            }
        },

        // Calculate ratings from actual review records.
        {
            $lookup: {
                from: Review.collection.name,
                let: {
                    artisanUserId: "$user._id"
                },
                pipeline: [
                    {
                        $match: {
                            $expr: {
                                $eq: [
                                    "$artisan",
                                    "$$artisanUserId"
                                ]
                            }
                        }
                    },
                    {
                        $group: {
                            _id: null,
                            totalReviews: {
                                $sum: 1
                            },
                            ratingAverage: {
                                $avg: "$rating"
                            }
                        }
                    }
                ],
                as: "reviewMetrics"
            }
        },


        // Check approved identity verification before ranking.
        {
            $lookup: {
                from: ArtisanVerification.collection.name,
                let: {
                    artisanUserId: "$user._id"
                },
                pipeline: [
                    {
                        $match: {
                            $expr: {
                                $and: [
                                    {
                                        $eq: [
                                            "$artisan",
                                            "$$artisanUserId"
                                        ]
                                    },
                                    {
                                        $eq: [
                                            "$status",
                                            "approved"
                                        ]
                                    }
                                ]
                            }
                        }
                    },
                    {
                        $limit: 1
                    }
                ],
                as: "approvedVerification"
            }
        },

        // Convert lookup results into usable numeric fields.
        {
            $addFields: {
                totalJobsCompleted: {
                    $ifNull: [
                        {
                            $arrayElemAt: [
                                "$verifiedJobs.total",
                                0
                            ]
                        },
                        0
                    ]
                },
                totalReviews: {
                    $ifNull: [
                        {
                            $arrayElemAt: [
                                "$reviewMetrics.totalReviews",
                                0
                            ]
                        },
                        0
                    ]
                },
                ratingAverage: {
                    $round: [
                        {
                            $ifNull: [
                                {
                                    $arrayElemAt: [
                                        "$reviewMetrics.ratingAverage",
                                        0
                                    ]
                                },
                                0
                            ]
                        },
                        2
                    ]
                },
                hasApprovedVerification: {
                    $gt: [
                        {
                            $size: "$approvedVerification"
                        },
                        0
                    ]
                }
            }
        },

        // Bayesian confidence-adjusted rating.
        // Five marketplace-average reviews are used as the prior.
        {
            $addFields: {
                adjustedRating: {
                    $cond: [
                        {
                            $eq: ["$totalReviews", 0]
                        },
                        marketplaceAverageRating,
                        {
                            $divide: [
                                {
                                    $add: [
                                        {
                                            $multiply: [
                                                "$ratingAverage",
                                                "$totalReviews"
                                            ]
                                        },
                                        {
                                            $multiply: [
                                                marketplaceAverageRating,
                                                5
                                            ]
                                        }
                                    ]
                                },
                                {
                                    $add: [
                                        "$totalReviews",
                                        5
                                    ]
                                }
                            ]
                        }
                    ]
                }
            }
        },

        // Calculate the completed-work contribution.
        // Maximum contribution: 0.15.
        {
            $addFields: {
                completionBonus: {
                    $multiply: [
                        {
                            $min: [
                                {
                                    $divide: [
                                        "$totalJobsCompleted",
                                        30
                                    ]
                                },
                                1
                            ]
                        },
                        0.15
                    ]
                }
            }
        },

        // Give new artisans an initial discovery opportunity.
// The bonus gradually decreases with verified jobs and reviews.
// Maximum contribution: 0.10.
        {
            $addFields: {
                exposureBonus: {
                    $max: [
                        0,
                        {
                            $subtract: [
                                0.10,
                                {
                                    $min: [
                                        0.10,
                                        {
                                            $add: [
                                                {
                                                    $multiply: [
                                                        "$totalJobsCompleted",
                                                        0.005
                                                    ]
                                                },
                                                {
                                                    $multiply: [
                                                        "$totalReviews",
                                                        0.005
                                                    ]
                                                }
                                            ]
                                        }
                                    ]
                                }
                            ]
                        }
                    ]
                }
            }
        },

        // Identity verification is a small trust advantage,
        // not a requirement for earning reputation.
        {
            $addFields: {
                verificationBonus: {
                    $cond: [
                        "$hasApprovedVerification",
                        0.05,
                        0
                    ]
                }
            }
        },

        // Calculate the final private discovery ranking score.
        {
            $addFields: {
                rankingScore: {
                    $add: [
                        "$adjustedRating",
                        "$completionBonus",
                        "$exposureBonus",
                        "$verificationBonus"
                    ]
                }
            }
        },

        // Rank before pagination.
        // Further fields provide deterministic tie-breaking.
        {
            $sort: {
                rankingScore: -1,
                adjustedRating: -1,
                totalJobsCompleted: -1,
                _id: 1
            }
        },

        // Count all matching profiles and paginate the ranked results.
        {
            $facet: {
                metadata: [
                    {
                        $count: "total"
                    }
                ],
                artisans: [
                    {
                        $skip: pagination.skip
                    },
                    {
                        $limit: pagination.limit
                    }
                ]
            }
        }
    ]);

    const discoveryResult = discoveryResults[0] || {};

    const profiles = discoveryResult.artisans || [];

    const total =
        discoveryResult.metadata?.[0]?.total || 0;

    // Fetch portfolio images only for artisans on this page.
    const artisanUserIds = profiles.map(
        (profile) => profile.user._id
    );

    const mediaRecords = artisanUserIds.length
        ? await ArtisanMedia.find({
            artisan: { $in: artisanUserIds }
        })
            .select("_id artisan url caption position uploadedAt")
            .sort({ position: 1, uploadedAt: -1 })
            .lean()
        : [];
    // Only approved identity verification records earn the public badge.
    const approvedVerificationRecords = artisanUserIds.length
        ? await ArtisanVerification.find({
            artisan: { $in: artisanUserIds },
            status: "approved"
        })
            .select("artisan")
            .lean()
        : [];

    const verifiedArtisanIds = new Set(
        approvedVerificationRecords.map(
            (record) => record.artisan.toString()
        )
    );

    const portfolioMap = new Map();

    for (const media of mediaRecords) {
        const key = media.artisan.toString();

        if (!portfolioMap.has(key)) {
            portfolioMap.set(key, []);
        }

        const portfolio = portfolioMap.get(key);

        if (portfolio.length < PUBLIC_PORTFOLIO_PREVIEW_LIMIT) {
            portfolio.push(serializePortfolioMedia(media));
        }
    }

    // Build the same public response structure as before.
    const artisans = profiles.map((profile) => {
        const user = profile.user;
        const userId = user._id.toString();

        return buildPublicArtisanSummary({
            profile,
            user,
            totalJobsCompleted: profile.totalJobsCompleted,
            reviewMetrics: {
                totalReviews: profile.totalReviews,
                ratingAverage: profile.ratingAverage
            },
            portfolio: portfolioMap.get(userId) || [],
            isIdentityVerified: verifiedArtisanIds.has(userId),
        });
    });

    return {
        artisans,
        pagination: {
            page: pagination.page,
            limit: pagination.limit,
            total,
            totalPages: Math.ceil(total / pagination.limit)
        }
    };
};

// Build public-safe reputation summaries for multiple artisans at once.
// Used by customer application lists to avoid one query per applicant.
exports.getPublicArtisanSummaries = async (artisanUserIds = []) => {
    const uniqueUserIds = [
        ...new Map(
            artisanUserIds
                .filter(Boolean)
                .map((id) => [id.toString(), id])
        ).values()
    ];

    if (!uniqueUserIds.length) {
        return new Map();
    }

    const profiles = await ArtisanProfile.find({
        user: { $in: uniqueUserIds }
    })
        .select("_id user tier")
        .lean();

    const profileByUserId = new Map(
        profiles.map((profile) => [
            profile.user.toString(),
            profile
        ])
    );

    const profileIds = profiles.map((profile) => profile._id);

    const [jobCounts, reviewMetrics, verifications] = await Promise.all([
        getVerifiedJobCounts(profileIds),
        getReviewMetrics(uniqueUserIds),
        ArtisanVerification.find({
            artisan: { $in: uniqueUserIds },
            status: "approved"
        })
            .select("artisan")
            .lean()
    ]);

    const verifiedUserIds = new Set(
        verifications.map((verification) =>
            verification.artisan.toString()
        )
    );

    return new Map(
        uniqueUserIds.map((userId) => {
            const userIdString = userId.toString();
            const profile = profileByUserId.get(userIdString);
            const metrics = reviewMetrics.get(userIdString) || {};

            return [
                userIdString,
                {
                    tier: profile?.tier || "starter",
                    ratingAverage: metrics.ratingAverage || 0,
                    totalReviews: metrics.totalReviews || 0,
                    totalJobsCompleted: profile
                        ? jobCounts.get(profile._id.toString()) || 0
                        : 0,
                    isIdentityVerified: verifiedUserIds.has(userIdString)
                }
            ];
        })
    );
};

// GET /api/artisans/public/:artisanId
exports.getPublicArtisanById = async (artisanId) => {
    if (!mongoose.Types.ObjectId.isValid(artisanId)) {
        return null;
    }

    const user = await User.findOne({
        _id: artisanId,
        role: "artisan",
        isActive: true
    })
        .select("_id fullName")
        .lean();

    if (!user) {
        return null;
    }

    const profile = await ArtisanProfile.findOne({
        user: user._id,
        isPublic: true
    }).lean();

    if (!profile) {
        return null;
    }

    const [
        totalJobsCompleted,
        reviewMetrics,
        reviews,
        portfolio,
        verification
    ] = await Promise.all([
        getVerifiedJobCounts([profile._id]).then(
            (counts) => counts.get(profile._id.toString()) || 0
        ),

        getReviewMetrics([user._id]).then(
            (metrics) => metrics.get(user._id.toString()) || {}
        ),

        Review.find({ artisan: user._id })
            .select("_id rating comment createdAt")
            .sort({ createdAt: -1 })
            .limit(PUBLIC_REVIEW_LIMIT)
            .lean(),

        ArtisanMedia.find({ artisan: user._id })
            .select("_id url caption position uploadedAt")
            .sort({ position: 1, uploadedAt: -1 })
            .lean(),

        ArtisanVerification.findOne({
            artisan: user._id,
            status: "approved"
        })
            .select("_id")
            .lean()
    ]);

    return {
        ...buildPublicArtisanSummary({
            profile,
            user,
            totalJobsCompleted,
            reviewMetrics,
            isIdentityVerified: Boolean(verification)
        }),
        coverPhoto: profile.coverPhoto?.url
            ? { url: profile.coverPhoto.url }
            : null,
        reviews: reviews.map(serializePublicReview),
        portfolio: portfolio.map(serializePortfolioMedia)
    };
};
