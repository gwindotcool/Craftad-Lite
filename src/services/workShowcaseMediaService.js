const { Readable } = require("stream");
const crypto = require("crypto");

const getCloudinary = require("../config/cloudinary");

const {
    enqueueFailedMediaCleanup
} = require("./workShowcaseMediaCleanupService");

const URL_EXPIRY_SECONDS = 5 * 60;
const ALLOWED_FORMATS = ["jpg", "jpeg", "png", "webp"];
const SUCCESSFUL_DELETE_RESULTS = new Set(["ok", "not found"]);

const deleteWorkShowcaseMedia = async (media = []) => {
    if (!media.length) {
        return;
    }

    const cloudinary = getCloudinary();

    const results = await Promise.allSettled(
        media.map((file) =>
            cloudinary.uploader.destroy(file.publicId, {
                resource_type: "image",
                type: "authenticated",
                invalidate: true
            })
        )
    );

    const failures = results
        .map((result, index) => {
            const file = media[index];

            if (result.status === "rejected") {
                return {
                    publicId: file.publicId,
                    error: result.reason
                };
            }

            const deletionResult = result.value?.result;

            if (!SUCCESSFUL_DELETE_RESULTS.has(deletionResult)) {
                return {
                    publicId: file.publicId,
                    error: new Error(
                        `Cloudinary did not confirm deletion of "${file.publicId}". Result: ${String(deletionResult)}`
                    )
                };
            }

            return null;
        })
        .filter(Boolean);

    if (failures.length) {
        const error = new AggregateError(
            failures.map(({ error: failure }) => failure),
            `Failed to confirm deletion of ${failures.length} of ${media.length} showcase image(s).`
        );

        error.failedPublicIds = failures.map(
            ({ publicId }) => publicId
        );

        throw error;
    }
};

const deleteOrQueueWorkShowcaseMedia = async (media = []) => {
    if (!media.length) {
        return;
    }

    try {
        await deleteWorkShowcaseMedia(media);
    } catch (error) {
        const failedPublicIds = [
            ...new Set(
                error.failedPublicIds ||
                media.map((file) => file.publicId).filter(Boolean)
            )
        ];

        try {
            await enqueueFailedMediaCleanup(failedPublicIds);

            error.cleanupQueuedPublicIds = failedPublicIds;
        } catch (queueError) {
            error.cleanupQueueFailedPublicIds = failedPublicIds;

            console.error(
                "CRITICAL: Cloudinary cleanup failed and its retry could not be persisted.",
                {
                    failedPublicIds,
                    deletionError: error.message,
                    queueError: queueError.message
                }
            );
        }

        throw error;
    }
};

const uploadSingleWorkShowcaseImage = async (file) => {
    const cloudinary = getCloudinary();

    const sha256 = crypto
        .createHash("sha256")
        .update(file.buffer)
        .digest("hex");

    return new Promise((resolve, reject) => {
        const uploadStream = cloudinary.uploader.upload_stream(
            {
                folder: "craftad/work-showcases",
                resource_type: "image",
                type: "authenticated"
            },
            (error, result) => {
                if (error) {
                    reject(error);
                    return;
                }

                const metadataIsValid =
                    Boolean(result?.asset_id) &&
                    Boolean(result?.public_id) &&
                    result.resource_type === "image" &&
                    ALLOWED_FORMATS.includes(result.format);

                if (!metadataIsValid) {
                    const metadataError = new Error(
                        "Cloudinary returned incomplete or unsupported showcase image metadata."
                    );

                    // Cloudinary may have stored the image even though
                    // its response metadata is incomplete. If we have
                    // its public ID, attempt to remove that asset.
                    if (result?.public_id) {
                        deleteOrQueueWorkShowcaseMedia([
                            { publicId: result.public_id }
                        ])
                            .catch((cleanupError) => {
                                console.error(
                                    "Failed to clean up an image with invalid Cloudinary metadata:",
                                    cleanupError
                                );

                                metadataError.cleanupFailedPublicIds =
                                    cleanupError.failedPublicIds || [
                                        result.public_id
                                    ];

                                metadataError.cleanupQueuedPublicIds =
                                    cleanupError.cleanupQueuedPublicIds || [];

                                metadataError.cleanupQueueFailedPublicIds =
                                    cleanupError.cleanupQueueFailedPublicIds || [];
                            })
                            .finally(() => reject(metadataError));

                        return;
                    }

                    reject(metadataError);
                    return;
                }

                resolve({
                    assetId: result.asset_id,
                    publicId: result.public_id,
                    resourceType: "image",
                    format: result.format,
                    mimeType: file.mimetype,
                    size: file.size,
                    sha256
                });
            }
        );

        Readable.from([file.buffer]).pipe(uploadStream);
    });
};

const generateWorkShowcasePreviewUrl = (media) => {
    if (
        !media?.publicId ||
        !media?.format ||
        media.resourceType !== "image" ||
        !ALLOWED_FORMATS.includes(media.format)
    ) {
        const error = new Error(
            "Invalid private showcase image metadata."
        );

        error.statusCode = 400;
        throw error;
    }

    const cloudinary = getCloudinary();

    const expiresAt =
        Math.floor(Date.now() / 1000) + URL_EXPIRY_SECONDS;

    return cloudinary.utils.private_download_url(
        media.publicId,
        media.format,
        {
            resource_type: "image",
            type: "authenticated",
            expires_at: expiresAt
        }
    );
};

const uploadWorkShowcaseImages = async (files = []) => {
    if (!Array.isArray(files) || files.length === 0) {
        const error = new Error(
            "At least one showcase image is required."
        );

        error.statusCode = 400;
        throw error;
    }

    if (files.length > 10) {
        const error = new Error(
            "A showcase can contain no more than 10 images."
        );

        error.statusCode = 400;
        throw error;
    }

    const uploadedMedia = [];

    try {
        for (const file of files) {
            const uploaded = await uploadSingleWorkShowcaseImage(file);
            uploadedMedia.push(uploaded);
        }

        return uploadedMedia;
    } catch (error) {
        if (uploadedMedia.length > 0) {
            try {
                await deleteOrQueueWorkShowcaseMedia(uploadedMedia);
            } catch (cleanupError) {
                console.error(
                    "Failed to clean up showcase images after upload failure:",
                    cleanupError
                );

                error.cleanupFailedPublicIds = [
                    ...new Set([
                        ...(error.cleanupFailedPublicIds || []),
                        ...(cleanupError.failedPublicIds || [])
                    ])
                ];
            }
        }

        throw error;
    }
};

module.exports = {
    uploadWorkShowcaseImages,
    deleteWorkShowcaseMedia,
    deleteOrQueueWorkShowcaseMedia,
    generateWorkShowcasePreviewUrl
};
