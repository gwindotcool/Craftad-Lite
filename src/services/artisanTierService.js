const ArtisanProfile = require("../models/ArtisanProfile");
const Job = require("../models/Job");
const Review = require("../models/Review");

// Tier requirements, from highest to lowest.
// Reputation depends on verified work and genuine customer reviews.
// Identity verification is a separate trust indicator.
const TIER_REQUIREMENTS = [
    {
        tier: "elite",
        minimumJobs: 30,
        minimumRating: 4.8,
        minimumReviews: 15
    },
    {
        tier: "professional",
        minimumJobs: 10,
        minimumRating: 4.5,
        minimumReviews: 5
    },
    {
        tier: "developing_professional",
        minimumJobs: 3,
        minimumRating: 4.0,
        minimumReviews: 2
    }
];

const roundRating = (rating) =>
    Math.round(rating * 100) / 100;

const queryWithSession = (query, session) => {
    return session ? query.session(session) : query;
};

/**
 * Determines the highest reputation tier an artisan qualifies for.
 *
 * Identity verification is deliberately independent of reputation.
 */
const calculateArtisanTier = ({
                                  totalJobsCompleted,
                                  ratingAverage,
                                  totalReviews
                              }) => {
    for (const requirement of TIER_REQUIREMENTS) {
        const meetsRequirements =
            totalJobsCompleted >= requirement.minimumJobs &&
            ratingAverage >= requirement.minimumRating &&
            totalReviews >= requirement.minimumReviews;

        if (meetsRequirements) {
            return requirement.tier;
        }
    }

    return "starter";
};

/**
 * Recalculates an artisan's actual performance metrics and tier.
 *
 * Source of truth:
 * - Completed jobs: verified payout records on Job.
 * - Reviews: actual Review documents.
 *
 * An optional MongoDB session allows this operation to participate
 * in an existing transaction.
 */
const recalculateArtisanTier = async ({
                                          artisanUserId,
                                          session = null
                                      }) => {
    if (!artisanUserId) {
        throw new Error("Artisan user ID is required");
    }

    // 1. Find the artisan's profile.
    let profileQuery = ArtisanProfile.findOne({
        user: artisanUserId
    });

    profileQuery = queryWithSession(profileQuery, session);

    const artisanProfile = await profileQuery;

    // An artisan may submit identity verification before creating
    // an artisan profile. That should not break the admin decision.
    if (!artisanProfile) {
        return null;
    }

    // 2. Count only jobs with genuine verified payout evidence.
    let completedJobsQuery = Job.countDocuments({
        assignedArtisan: artisanProfile._id,
        status: { $in: ["customer_confirmed", "paid"] },
        "verifiedWork.isVerified": true,
        "verifiedWork.escrow": { $ne: null },
        "verifiedWork.payoutTransaction": { $ne: null }
    });

    completedJobsQuery = queryWithSession(
        completedJobsQuery,
        session
    );

    const totalJobsCompleted = await completedJobsQuery;

    // 3. Calculate review count and average from actual reviews.
    const reviewPipeline = [
        {
            $match: {
                artisan: artisanUserId
            }
        },
        {
            $group: {
                _id: null,
                totalReviews: { $sum: 1 },
                ratingAverage: { $avg: "$rating" }
            }
        }
    ];

    let reviewAggregation = Review.aggregate(reviewPipeline);

    if (session) {
        reviewAggregation = reviewAggregation.session(session);
    }

    const reviewResults = await reviewAggregation;

    const totalReviews = reviewResults[0]?.totalReviews || 0;

    // Keep the true average for tier eligibility.
    // Rounding is only for the cached profile value.
    const actualRatingAverage =
        reviewResults[0]?.ratingAverage ?? 0;

    const ratingAverage = roundRating(actualRatingAverage);


    // 4. Calculate reputation using actual performance records.
    const newTier = calculateArtisanTier({
        totalJobsCompleted,
        ratingAverage: actualRatingAverage,
        totalReviews
    });

    // 5. Synchronize cached profile metrics.
    const tierChanged = artisanProfile.tier !== newTier;

    artisanProfile.totalJobsCompleted = totalJobsCompleted;
    artisanProfile.totalReviews = totalReviews;
    artisanProfile.ratingAverage = ratingAverage;
    artisanProfile.tier = newTier;

    if (tierChanged) {
        artisanProfile.tierUpdatedAt = new Date();
    }

    await artisanProfile.save(
        session ? { session } : undefined
    );

    return artisanProfile;
};

module.exports = {
    TIER_REQUIREMENTS,
    calculateArtisanTier,
    recalculateArtisanTier
};
