
const { Readable } = require("stream");
const getCloudinary = require("../config/cloudinary");

const URL_EXPIRY_SECONDS = 5 * 60;

const getResourceType = (mimeType) => {
    const allowedImageTypes = [
        "image/jpeg",
        "image/png",
        "image/webp"
    ];

    if (allowedImageTypes.includes(mimeType)) {
        return "image";
    }

    if (mimeType === "application/pdf") {
        return "raw";
    }

    const error = new Error("Unsupported verification document type.");
    error.statusCode = 400;

    throw error;
};
// Upload one identity document as a private authenticated asset.
const uploadVerificationDocument = async (file) => {
    if (
        !file ||
        !Buffer.isBuffer(file.buffer) ||
        !file.mimetype ||
        !file.size
    ) {
        const error = new Error("A valid verification document is required.");
        error.statusCode = 400;
        throw error;
    }

    const resourceType = getResourceType(file.mimetype);
    const cloudinary = getCloudinary();

    return new Promise((resolve, reject) => {
        const uploadStream = cloudinary.uploader.upload_stream(
            {
                folder: "craftad/verification",
                resource_type: resourceType,
                type: "authenticated"
            },
            (error, result) => {
                if (error) {
                    return reject(error);
                }

                if (
                    !result?.public_id ||
                    !result?.format ||
                    result.resource_type !== resourceType
                ) {
                    return reject(
                        new Error(
                            "Cloudinary returned incomplete verification document metadata."
                        )
                    );
                }

                resolve({
                    publicId: result.public_id,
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

// Delete an authenticated verification document.
const deleteVerificationDocument = async (document) => {
    if (!document?.publicId || !document?.resourceType) {
        return;
    }

    const cloudinary = getCloudinary();

    const result = await cloudinary.uploader.destroy(
        document.publicId,
        {
            resource_type: document.resourceType,
            type: "authenticated",
            invalidate: true
        }
    );

    if (result?.result !== "ok" && result?.result !== "not found") {
        throw new Error(
            "Cloudinary could not confirm deletion of the verification document."
        );
    }
};

// Generate a short-lived private document URL.
// The controller must authorize the requester before calling this.
const generateVerificationDocumentUrl = (document) => {
    const allowedResourceTypes = ["image", "raw"];
    const allowedFormats = ["jpg", "jpeg", "png", "webp", "pdf"];

    if (
        !document?.publicId ||
        !allowedResourceTypes.includes(document.resourceType) ||
        !allowedFormats.includes(document.format)
    ) {
        const error = new Error("Invalid verification document metadata.");
        error.statusCode = 400;
        throw error;
    }

    const cloudinary = getCloudinary();

    const expiresAt =
        Math.floor(Date.now() / 1000) + URL_EXPIRY_SECONDS;

    return cloudinary.utils.private_download_url(
        document.publicId,
        document.format,
        {
            resource_type: document.resourceType,
            type: "authenticated",
            expires_at: expiresAt
        }
    );
};

module.exports = {
    uploadVerificationDocument,
    deleteVerificationDocument,
    generateVerificationDocumentUrl
};
