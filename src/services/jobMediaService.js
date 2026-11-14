const { Readable } = require("stream");
const getCloudinary = require("../config/cloudinary");

const uploadSingleFile = async (file) => {
    const cloudinary = getCloudinary();

    return new Promise((resolve, reject) => {
        const uploadStream = cloudinary.uploader.upload_stream(
            {
                folder: "craftad/jobs",
                resource_type: "auto"
            },
            (error, result) => {
                if (error) return reject(error);

                if (!result?.secure_url || !result?.public_id) {
                    return reject(
                        new Error("Cloudinary returned an incomplete upload result.")
                    );
                }

                resolve({
                    url: result.secure_url,
                    key: result.public_id,
                    mimeType: file.mimetype,
                    size: file.size,
                    originalName: file.originalname
                });
            }
        );

        Readable.from(file.buffer).pipe(uploadStream);
    });
};

const deleteJobMedia = async (media = []) => {
    if (!media.length) return;

    const cloudinary = getCloudinary();

    const results = await Promise.allSettled(
        media.map((file) =>
            cloudinary.uploader.destroy(file.key, {
                resource_type: file.mimeType.startsWith("video/")
                    ? "video"
                    : "image"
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
            `Failed to delete ${failures.length} of ${media.length} uploaded media file(s).`
        );

        error.failedKeys = failures.map(({ file }) => file.key);

        throw error;
    }
};

const uploadJobMedia = async (files = []) => {
    const uploadedMedia = [];

    try {
        for (const file of files) {
            const uploaded = await uploadSingleFile(file);
            uploadedMedia.push(uploaded);
        }

        return uploadedMedia;
    } catch (error) {
        if (uploadedMedia.length) {
            try {
                await deleteJobMedia(uploadedMedia);
            } catch (cleanupError) {
                console.error(
                    "Failed to clean up media after an upload failure:",
                    cleanupError
                );
            }
        }

        throw error;
    }
};

module.exports = {
    uploadJobMedia,
    deleteJobMedia
};
