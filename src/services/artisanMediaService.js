
const { Readable } = require("stream");
const getCloudinary = require("../config/cloudinary");

const uploadPortfolioImage = async (file) => {
    if (!file || !Buffer.isBuffer(file.buffer)) {
        throw new Error("A valid portfolio image is required.");
    }

    const cloudinary = getCloudinary();

    return new Promise((resolve, reject) => {
        const uploadStream = cloudinary.uploader.upload_stream(
            {
                folder: "craftad/artisan-portfolio",
                resource_type: "image",
                type: "upload"
            },
            (error, result) => {
                if (error) {
                    return reject(error);
                }

                if (
                    !result?.public_id ||
                    !result?.secure_url ||
                    !result?.format ||
                    result.resource_type !== "image"
                ) {
                    return reject(
                        new Error(
                            "Cloudinary returned incomplete portfolio image metadata."
                        )
                    );
                }

                resolve({
                    publicId: result.public_id,
                    url: result.secure_url,
                    resourceType: result.resource_type,
                    format: result.format,
                    mimeType: file.mimetype,
                    size: file.size
                });
            }
        );

        Readable.from([file.buffer]).pipe(uploadStream);
    });
};

const deletePortfolioImage = async (media) => {
    if (!media?.publicId) {
        throw new Error("Portfolio image reference is required.");
    }

    const cloudinary = getCloudinary();

    const result = await cloudinary.uploader.destroy(
        media.publicId,
        {
            resource_type: "image",
            type: "upload",
            invalidate: true
        }
    );

    if (result.result !== "ok" && result.result !== "not found") {
        throw new Error("Cloudinary could not delete the portfolio image.");
    }

    return result;
};

module.exports = {
    uploadPortfolioImage,
    deletePortfolioImage
};
