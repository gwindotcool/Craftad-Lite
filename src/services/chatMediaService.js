
const { Readable } = require("stream");
const getCloudinary = require("../config/cloudinary");

const URL_EXPIRY_SECONDS = 5 * 60;

const getResourceType = (mimeType) => {
    if (mimeType.startsWith("image/")) return "image";
    if (mimeType.startsWith("video/")) return "video";

    const error = new Error("Unsupported chat media type.");
    error.statusCode = 400;
    throw error;
};

// Upload one file as an authenticated Cloudinary asset.
const uploadSingleChatMedia = async (file) => {
    const cloudinary = getCloudinary();
    const resourceType = getResourceType(file.mimetype);

    return new Promise((resolve, reject) => {
        const uploadStream = cloudinary.uploader.upload_stream(
            {
                folder: "craftad/chat",
                resource_type: resourceType,
                type: "authenticated"
            },
            (error, result) => {
                if (error) return reject(error);

                if (
                    !result?.public_id ||
                    !result?.format ||
                    !result?.resource_type
                ) {
                    return reject(
                        new Error(
                            "Cloudinary returned incomplete chat media metadata."
                        )
                    );
                }

                resolve({
                    publicId: result.public_id,
                    resourceType: result.resource_type,
                    format: result.format,
                    mimeType: file.mimetype,
                    size: file.size,
                    originalName: file.originalname
                });
            }
        );

        Readable.from([file.buffer]).pipe(uploadStream);
    });
};

// Upload multiple files and clean up successful uploads
// if a later upload fails.
const uploadChatAttachments = async (files = []) => {
    const uploadedMedia = [];

    try {
        for (const file of files) {
            const uploaded = await uploadSingleChatMedia(file);
            uploadedMedia.push(uploaded);
        }

        return uploadedMedia;
    } catch (error) {
        if (uploadedMedia.length) {
            try {
                await deleteChatMedia(uploadedMedia);
            } catch (cleanupError) {
                console.error(
                    "Failed to clean up chat media after upload failure:",
                    cleanupError
                );
            }
        }

        throw error;
    }
};

// Delete authenticated assets from Cloudinary.
const deleteChatMedia = async (media = []) => {
    if (!media.length) return;

    const cloudinary = getCloudinary();

    const results = await Promise.allSettled(
        media.map((file) =>
            cloudinary.uploader.destroy(file.publicId, {
                resource_type: file.resourceType,
                type: "authenticated",
                invalidate: true
            })
        )
    );

    const failures = results
        .map((result, index) => ({
            result,
            file: media[index]
        }))
        .filter(({ result }) => result.status === "rejected");

    if (failures.length) {
        const error = new AggregateError(
            failures.map(({ result }) => result.reason),
            `Failed to delete ${failures.length} of ${media.length} chat media file(s).`
        );

        error.failedPublicIds = failures.map(
            ({ file }) => file.publicId
        );

        throw error;
    }
};

// Generate a temporary delivery URL.
// Call this only after verifying conversation membership.
const generateChatMediaUrl = (media) => {
    if (
        !media?.publicId ||
        !media?.format ||
        !["image", "video"].includes(media.resourceType)
    ) {
        throw new Error("Invalid chat media metadata.");
    }

    const cloudinary = getCloudinary();

    const expiresAt =
        Math.floor(Date.now() / 1000) + URL_EXPIRY_SECONDS;

    return cloudinary.utils.private_download_url(
        media.publicId,
        media.format,
        {
            resource_type: media.resourceType,
            type: "authenticated",
            expires_at: expiresAt
        }
    );
};

module.exports = {
    uploadChatAttachments,
    deleteChatMedia,
    generateChatMediaUrl
};
