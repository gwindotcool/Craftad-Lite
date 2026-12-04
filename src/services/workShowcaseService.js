
const mongoose = require("mongoose");

const Job = require("../models/Job");
const ArtisanProfile = require("../models/ArtisanProfile");
const WorkShowcase = require("../models/WorkShowcase");

const createNotification = require("../utils/notification");

const {
    uploadWorkShowcaseImages,
    deleteOrQueueWorkShowcaseMedia,
    generateWorkShowcasePreviewUrl
} = require("./workShowcaseMediaService");

const sameId = (a, b) =>
    Boolean(a && b) && a.toString() === b.toString();

const fail = (message, statusCode = 400) => {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
};

const validateDescription = (description) => {
    if (typeof description !== "string") {
        throw fail("A showcase description is required.");
    }

    const trimmed = description.trim();

    if (trimmed.length < 10 || trimmed.length > 2000) {
        throw fail(
            "The showcase description must contain 10 to 2,000 characters."
        );
    }

    return trimmed;
};

const getEligibleJob = async (jobId, artisanUserId) => {
    if (!mongoose.isValidObjectId(jobId)) {
        throw fail("Invalid job ID.");
    }

    const [job, profile] = await Promise.all([
        Job.findById(jobId),
        ArtisanProfile.findOne({ user: artisanUserId })
    ]);

    if (!job) {
        throw fail("Job not found.", 404);
    }

    if (!profile) {
        throw fail("Artisan profile not found.", 404);
    }

    if (!sameId(job.assignedArtisan, profile._id)) {
        throw fail("You are not the artisan assigned to this job.", 403);
    }

    if (
        job.verifiedWork?.isVerified !== true ||
        !job.verifiedWork?.escrow ||
        !job.verifiedWork?.payoutTransaction
    ) {
        throw fail(
            "Only jobs with verified, successfully paid work qualify for a showcase.",
            409
        );
    }

    return { job, profile };
};

const createSnapshot = (showcase, requestedAt = new Date()) => ({
    version: showcase.version,
    description: showcase.description,
    mediaAssetIds: showcase.stagedMedia.map((item) => item.assetId),
    mediaHashes: showcase.stagedMedia.map((item) => item.sha256),
    requestedAt
});

const snapshotMatchesCurrentContent = (showcase, snapshot) => {
    if (!snapshot || snapshot.version !== showcase.version) {
        return false;
    }

    const currentAssetIds = showcase.stagedMedia.map(
        (item) => item.assetId
    );

    const currentHashes = showcase.stagedMedia.map(
        (item) => item.sha256
    );

    return (
        snapshot.description === showcase.description &&
        JSON.stringify(snapshot.mediaAssetIds) ===
        JSON.stringify(currentAssetIds) &&
        JSON.stringify(snapshot.mediaHashes) ===
        JSON.stringify(currentHashes)
    );
};

const createShowcase = async ({
         artisanUserId,
         jobId,
         description,
         files
    }) => {
    const cleanDescription = validateDescription(description);

    const { job, profile } = await getEligibleJob(
        jobId,
        artisanUserId
    );

    const existing = await WorkShowcase.findOne({ job: job._id });

    if (existing) {
        throw fail(
            "A showcase already exists for this job. Update the existing showcase instead.",
            409
        );
    }

    const uploadedMedia = await uploadWorkShowcaseImages(files);

    try {
        return await WorkShowcase.create({
            job: job._id,
            customer: job.customer,
            artisan: artisanUserId,
            artisanProfile: profile._id,
            description: cleanDescription,
            stagedMedia: uploadedMedia,
            status: "draft",
            version: 1
        });
    } catch (error) {
        try {
            await deleteOrQueueWorkShowcaseMedia(uploadedMedia);
        } catch (cleanupError) {
            console.error(
                "Showcase creation cleanup failed:",
                cleanupError
            );
        }

        if (error.code === 11000) {
            throw fail(
                "A showcase already exists for this job.",
                409
            );
        }

        throw error;
    }
};



const updateShowcase = async ({
                                  artisanUserId,
                                  showcaseId,
                                  description,
                                  files
                              }) => {
    if (!mongoose.isValidObjectId(showcaseId)) {
        throw fail("Invalid showcase ID.");
    }

    const showcase = await WorkShowcase.findById(showcaseId);

    if (!showcase) {
        throw fail("Showcase not found.", 404);
    }

    if (!sameId(showcase.artisan, artisanUserId)) {
        throw fail("You cannot edit another artisan's showcase.", 403);
    }

    const cleanDescription =
        description === undefined
            ? showcase.description
            : validateDescription(description);

    const newFiles = Array.isArray(files) ? files : [];

    const descriptionChanged =
        cleanDescription !== showcase.description;

    const imagesChanged = newFiles.length > 0;

    // Do not invalidate customer consent when no actual
    // showcase content has changed.
    if (!descriptionChanged && !imagesChanged) {
        throw fail(
            "No changes were provided. Update the description or replace the images."
        );
    }

    let replacementMedia = null;

    if (newFiles.length > 0) {
        replacementMedia = await uploadWorkShowcaseImages(newFiles);
    }

    const oldMedia = showcase.stagedMedia.map((item) => ({
        publicId: item.publicId
    }));

    const updateFields = {
        description: cleanDescription,
        status: "draft",
        consentSnapshot: null,
        consentRequestedAt: null,
        publishedAt: null,
        withdrawnAt: null
    };

    if (replacementMedia) {
        updateFields.stagedMedia = replacementMedia;
    }

    let updated;

    try {
        // Atomic compare-and-set:
        // Only update if nobody has changed this showcase
        // since we originally read it.
        updated = await WorkShowcase.findOneAndUpdate(
            {
                _id: showcase._id,
                artisan: artisanUserId,
                version: showcase.version,
                status: showcase.status
            },
            {
                $set: updateFields,
                $inc: { version: 1 }
            },
            {
                new: true,
                runValidators: true
            }
        );

        if (!updated) {
            throw fail(
                "This showcase changed while you were editing it. Refresh and try again.",
                409
            );
        }
    } catch (error) {
        // The replacement images were uploaded but the database
        // update did not succeed. Remove those unused uploads.
        if (replacementMedia) {
            try {
                await deleteOrQueueWorkShowcaseMedia(replacementMedia);
            } catch (cleanupError) {
                console.error(
                    "Failed to clean up replacement showcase images:",
                    cleanupError
                );
            }
        }

        throw error;
    }

    // The database update has committed.
    // Old images can now be deleted safely.
    if (replacementMedia && oldMedia.length > 0) {
        try {
            await deleteOrQueueWorkShowcaseMedia(oldMedia);
        } catch (cleanupError) {
            console.error(
                "Old showcase image cleanup requires attention:",
                cleanupError
            );
        }
    }

    return updated;
};



const requestConsent = async ({
         artisanUserId,
         showcaseId
    }) => {

    if (!mongoose.isValidObjectId(showcaseId)) {
        throw fail("Invalid showcase ID.");
    }

    const showcase = await WorkShowcase.findById(showcaseId);

    if (!showcase) {
        throw fail("Showcase not found.", 404);
    }

    if (!sameId(showcase.artisan, artisanUserId)) {
        throw fail(
            "You cannot request consent for another artisan's showcase.",
            403
        );
    }

    if (!["draft", "rejected", "withdrawn"].includes(showcase.status)) {
        throw fail(
            "This showcase cannot currently be submitted for consent.",
            409
        );
    }

    if (!showcase.stagedMedia.length) {
        throw fail("Add at least one image before requesting consent.");
    }

    const requestedAt = new Date();
    const snapshot = createSnapshot(showcase, requestedAt);

    // Generate previews before changing the database.
    // If URL generation fails, the showcase remains unchanged.
    const previews = showcase.stagedMedia.map((media) => ({
        url: generateWorkShowcasePreviewUrl(media),
        expiresInSeconds: 300
    }));

    // Compare-and-set: only submit if the content and status
    // are still the versions we originally read.
    const updated = await WorkShowcase.findOneAndUpdate(
        {
            _id: showcase._id,
            artisan: artisanUserId,
            version: showcase.version,
            status: showcase.status
        },
        {
            $set: {
                consentSnapshot: snapshot,
                consentRequestedAt: requestedAt,
                status: "pending_consent"
            }
        },
        {
            new: true,
            runValidators: true
        }
    );

    if (!updated) {
        throw fail(
            "This showcase changed while consent was being requested. Refresh and try again.",
            409
        );
    }

    // Notify only after the database confirms the request.
    await createNotification({
        user: updated.customer,
        sender: artisanUserId,
        type: "WORK_SHOWCASE_CONSENT_REQUESTED",
        title: "Work showcase approval requested",
        message: "An artisan has submitted completed work for your approval. Review the exact photos and description before deciding.",
        job: updated.job
    });

    return {
        showcase: updated,
        preview: {
            description: snapshot.description,
            images: previews,
            version: snapshot.version,
            requestedAt
        }
    };
};

const getCustomerConsentRequests = async ({
         customerUserId,
         page = 1,
         limit = 10
    }) => {
    if (!mongoose.isValidObjectId(customerUserId)) {
        throw fail("Invalid customer ID.");
    }

    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const safeLimit = Math.min(
        20,
        Math.max(1, Number.parseInt(limit, 10) || 10)
    );

    // Only return requests whose current content still matches
    // the exact version submitted for customer approval.
    const filter = {
        customer: customerUserId,
        status: "pending_consent",
        $expr: {
            $and: [
                { $eq: ["$consentSnapshot.version", "$version"] },
                { $eq: ["$consentSnapshot.description", "$description"] },
                {
                    $eq: [
                        "$consentSnapshot.mediaAssetIds",
                        {
                            $map: {
                                input: "$stagedMedia",
                                as: "media",
                                in: "$$media.assetId"
                            }
                        }
                    ]
                },
                {
                    $eq: [
                        "$consentSnapshot.mediaHashes",
                        {
                            $map: {
                                input: "$stagedMedia",
                                as: "media",
                                in: "$$media.sha256"
                            }
                        }
                    ]
                }
            ]
        }
    };

    const [requests, total] = await Promise.all([
        WorkShowcase.find(filter)
            .sort({ consentRequestedAt: -1 })
            .skip((safePage - 1) * safeLimit)
            .limit(safeLimit)
            .select(
                "_id description artisan consentSnapshot stagedMedia"
            )
            .populate({
                path: "artisan",
                select: "fullName"
            })
            .lean(),
        WorkShowcase.countDocuments(filter)
    ]);

    return {
        items: requests.map((showcase) => ({
                showcaseId: showcase._id,
                artisan: {
                    id: showcase.artisan?._id || null,
                    name: showcase.artisan?.fullName || "Artisan"
                },
                description: showcase.consentSnapshot.description,
                version: showcase.consentSnapshot.version,
                requestedAt: showcase.consentSnapshot.requestedAt,
                imageCount: showcase.stagedMedia.length
            })),
        pagination: {
            page: safePage,
            limit: safeLimit,
            total,
            pages: Math.ceil(total / safeLimit)
        }
    };
};
const getCustomerConsentPreview = async ({
                                             customerUserId,
                                             showcaseId
                                         }) => {
    if (!mongoose.isValidObjectId(showcaseId)) {
        throw fail("Invalid showcase ID.");
    }

    if (!mongoose.isValidObjectId(customerUserId)) {
        throw fail("Invalid customer ID.");
    }

    const showcase = await WorkShowcase.findOne({
        _id: showcaseId,
        customer: customerUserId,
        status: "pending_consent"
    }).select(
        "_id description stagedMedia version consentSnapshot consentRequestedAt"
    ).lean();

    if (!showcase) {
        throw fail(
            "Pending consent request not found.",
            404
        );
    }

    if (
        !snapshotMatchesCurrentContent(
            showcase,
            showcase.consentSnapshot
        )
    ) {
        throw fail(
            "The showcase content has changed. The artisan must submit it again for consent.",
            409
        );
    }

    return {
        showcaseId: showcase._id,
        description: showcase.consentSnapshot.description,
        version: showcase.consentSnapshot.version,
        requestedAt: showcase.consentSnapshot.requestedAt,
        images: showcase.stagedMedia.map((media) => ({
            url: generateWorkShowcasePreviewUrl(media),
            expiresInSeconds: 300
        }))
    };
};

const validateConsentReason = (reason) => {
    if (reason === undefined || reason === null) {
        return null;
    }

    if (typeof reason !== "string") {
        throw fail("Consent reason must be a string.");
    }

    const cleanReason = reason.trim();

    if (cleanReason.length > 1000) {
        throw fail("Consent reason cannot exceed 1,000 characters.");
    }

    return cleanReason || null;
};

const respondToConsent = async ({
         customerUserId,
         showcaseId,
         decision,
         reason
    }) => {
    if (!["approved", "rejected"].includes(decision)) {
        throw fail("Decision must be approved or rejected.");
    }

    if (!mongoose.isValidObjectId(showcaseId)) {
        throw fail("Invalid showcase ID.");
    }

    const cleanReason = validateConsentReason(reason);

    const showcase = await WorkShowcase.findById(showcaseId);

    if (!showcase) {
        throw fail("Showcase not found.", 404);
    }

    if (!sameId(showcase.customer, customerUserId)) {
        throw fail("You cannot respond to another customer's consent request.", 403);
    }

    if (showcase.status !== "pending_consent") {
        throw fail("This showcase is not awaiting consent.", 409);
    }

    if (!snapshotMatchesCurrentContent(
        showcase,
        showcase.consentSnapshot
    )) {
        throw fail(
            "The showcase content has changed. A new consent request is required.",
            409
        );
    }

    const snapshot = showcase.consentSnapshot;
    const decidedAt = new Date();

    const historyEntry = {
        version: snapshot.version,
        descriptionSnapshot: snapshot.description,
        mediaAssetIds: [...snapshot.mediaAssetIds],
        mediaHashes: [...snapshot.mediaHashes],
        decision,
        decidedBy: customerUserId,
        decidedAt,
        reason: cleanReason
    };

    const updated = await WorkShowcase.findOneAndUpdate(
        {
            _id: showcase._id,
            customer: customerUserId,
            status: "pending_consent",
            version: snapshot.version,
            "consentSnapshot.version": snapshot.version,
            "consentSnapshot.description": snapshot.description,
            "consentSnapshot.mediaAssetIds": snapshot.mediaAssetIds,
            "consentSnapshot.mediaHashes": snapshot.mediaHashes
        },
        {
            $set: {
                status: decision === "approved" ? "published" : "rejected",
                publishedAt: decision === "approved" ? decidedAt : null,
                withdrawnAt: null
            },
            $push: {
                consentHistory: historyEntry
            }
        },
        {
            new: true,
            runValidators: true
        }
    );

    if (!updated) {
        throw fail(
            "This consent request has already changed. Refresh and try again.",
            409
        );
    }

    await createNotification({
        user: updated.artisan,
        sender: customerUserId,
        type: decision === "approved"
            ? "WORK_SHOWCASE_CONSENT_APPROVED"
            : "WORK_SHOWCASE_CONSENT_REJECTED",
        title: decision === "approved"
            ? "Work showcase approved"
            : "Work showcase rejected",
        message: decision === "approved"
            ? "The customer approved your submitted work showcase."
            : "The customer declined publication of your submitted work showcase.",
        job: updated.job
    });

    return updated;
};

const withdrawConsent = async ({
         customerUserId,
         showcaseId,
         reason
    }) => {
    if (!mongoose.isValidObjectId(showcaseId)) {
        throw fail("Invalid showcase ID.");
    }

    const showcase = await WorkShowcase.findById(showcaseId);

    if (!showcase) {
        throw fail("Showcase not found.", 404);
    }

    if (!mongoose.isValidObjectId(showcaseId)) {
        throw fail("Invalid showcase ID.");
    }

    const cleanReason = validateConsentReason(reason);

    if (!sameId(showcase.customer, customerUserId)) {
        throw fail("You cannot withdraw another customer's consent.", 403);
    }

    if (
        showcase.status !== "published" ||
        !showcase.consentSnapshot ||
        !snapshotMatchesCurrentContent(
            showcase,
            showcase.consentSnapshot
        )
    ) {
        throw fail("This showcase does not have active consent.", 409);
    }

    const snapshot = showcase.consentSnapshot;
    const withdrawnAt = new Date();

    const updated = await WorkShowcase.findOneAndUpdate(
        {
            _id: showcase._id,
            customer: customerUserId,
            status: "published",
            version: snapshot.version,
            "consentSnapshot.version": snapshot.version,
            "consentSnapshot.description": snapshot.description,
            "consentSnapshot.mediaAssetIds": snapshot.mediaAssetIds,
            "consentSnapshot.mediaHashes": snapshot.mediaHashes
        },
        {
            $set: {
                status: "withdrawn",
                withdrawnAt,
                publishedAt: null
            },
            $push: {
                consentHistory: {
                    version: snapshot.version,
                    descriptionSnapshot: snapshot.description,
                    mediaAssetIds: [...snapshot.mediaAssetIds],
                    mediaHashes: [...snapshot.mediaHashes],
                    decision: "withdrawn",
                    decidedBy: customerUserId,
                    decidedAt: withdrawnAt,
                    reason: cleanReason
                }
            }
        },
        {
            new: true,
            runValidators: true
        }
    );

    if (!updated) {
        throw fail(
            "Consent has already changed. Refresh and try again.",
            409
        );
    }

    await createNotification({
        user: updated.artisan,
        sender: customerUserId,
        type: "WORK_SHOWCASE_CONSENT_WITHDRAWN",
        title: "Work showcase consent withdrawn",
        message: "The customer withdrew permission to display this work showcase.",
        job: updated.job
    });

    return updated;
};

const getArtisanShowcases = async ({
                                       artisanUserId,
                                       page = 1,
                                       limit = 10
                                   }) => {
    if (!mongoose.isValidObjectId(artisanUserId)) {
        throw fail("Invalid artisan ID.");
    }

    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const safeLimit = Math.min(
        20,
        Math.max(1, Number.parseInt(limit, 10) || 10)
    );

    const filter = {
        artisan: artisanUserId
    };

    const [showcases, total] = await Promise.all([
        WorkShowcase.find(filter)
            .sort({ updatedAt: -1 })
            .skip((safePage - 1) * safeLimit)
            .limit(safeLimit)
            .select(
                "job description status version stagedMedia consentRequestedAt publishedAt withdrawnAt createdAt updatedAt"
            )
            .populate({
                path: "job",
                select: "title category location status"
            })
            .lean(),
        WorkShowcase.countDocuments(filter)
    ]);

    return {
        items: showcases.map((showcase) => ({
            id: showcase._id,
            description: showcase.description,
            status: showcase.status,
            version: showcase.version,
            mediaCount: showcase.stagedMedia?.length || 0,
            consentRequestedAt: showcase.consentRequestedAt || null,
            publishedAt: showcase.publishedAt || null,
            withdrawnAt: showcase.withdrawnAt || null,
            createdAt: showcase.createdAt,
            updatedAt: showcase.updatedAt,
            job: showcase.job
                ? {
                    id: showcase.job._id,
                    title: showcase.job.title,
                    category: showcase.job.category,
                    location: showcase.job.location,
                    status: showcase.job.status
                }
                : null,
            images: (showcase.stagedMedia || []).map((media) => ({
                url: generateWorkShowcasePreviewUrl(media),
                expiresInSeconds: 300
            }))
        })),
        pagination: {
            page: safePage,
            limit: safeLimit,
            total,
            pages: Math.ceil(total / safeLimit)
        }
    };
};
const getPublicShowcases = async ({
         artisanProfileId,
         page = 1,
         limit = 10
    }) => {
    if (!mongoose.isValidObjectId(artisanProfileId)) {
        throw fail("Invalid artisan profile ID.");
    }

    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const safeLimit = Math.min(
        20,
        Math.max(1, Number.parseInt(limit, 10) || 10)
    );

    const profile = await ArtisanProfile.findOne({
        _id: artisanProfileId,
        isPublic: true
    }).select("_id");

    if (!profile) {
        throw fail("Public artisan profile not found.", 404);
    }

    // Fail closed: a published showcase is public only while its
    // current content exactly matches the customer's approved snapshot.
    const filter = {
        artisanProfile: profile._id,
        status: "published",
        $expr: {
            $and: [
                {
                    $eq: [
                        "$consentSnapshot.version",
                        "$version"
                    ]
                },
                {
                    $eq: [
                        "$consentSnapshot.description",
                        "$description"
                    ]
                },
                {
                    $eq: [
                        "$consentSnapshot.mediaAssetIds",
                        {
                            $map: {
                                input: { $ifNull: ["$stagedMedia", []] },
                                as: "media",
                                in: "$$media.assetId"
                            }
                        }
                    ]
                },
                {
                    $eq: [
                        "$consentSnapshot.mediaHashes",
                        {
                            $map: {
                                input: { $ifNull: ["$stagedMedia", []] },
                                as: "media",
                                in: "$$media.sha256"
                            }
                        }
                    ]
                }
            ]
        }
    };

    const [showcases, total] = await Promise.all([
        WorkShowcase.find(filter)
            .sort({ publishedAt: -1 })
            .skip((safePage - 1) * safeLimit)
            .limit(safeLimit)
            .select(
                "description stagedMedia version publishedAt createdAt consentSnapshot"
            )
            .lean(),
        WorkShowcase.countDocuments(filter)
    ]);

    return {
        items: showcases
            .filter((showcase) =>
                snapshotMatchesCurrentContent(
                    showcase,
                    showcase.consentSnapshot
                )
            )
            .map((showcase) => ({
                id: showcase._id,
                description: showcase.description,
                publishedAt: showcase.publishedAt,
                images: showcase.stagedMedia.map((media) => ({
                    url: generateWorkShowcasePreviewUrl(media),
                    expiresInSeconds: 300
                }))
            })),
        pagination: {
            page: safePage,
            limit: safeLimit,
            total,
            pages: Math.ceil(total / safeLimit)
        }
    };
};

module.exports = {
    createShowcase,
    updateShowcase,
    requestConsent,
    getCustomerConsentRequests,
    getCustomerConsentPreview,
    respondToConsent,
    withdrawConsent,
    getArtisanShowcases,
    getPublicShowcases
};
