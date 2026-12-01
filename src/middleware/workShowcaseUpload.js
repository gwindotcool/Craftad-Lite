
const multer = require("multer");

const ALLOWED_MIME_TYPES = [
    "image/jpeg",
    "image/png",
    "image/webp"
];

const ALLOWED_FIELDS = ["description", "jobId"];

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MAX_FILES = 10;

const detectFileType = (buffer) => {
    if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
        return null;
    }

    if (
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff
    ) {
        return "image/jpeg";
    }

    if (
        buffer.subarray(0, 8).equals(
            Buffer.from([
                0x89, 0x50, 0x4e, 0x47,
                0x0d, 0x0a, 0x1a, 0x0a
            ])
        )
    ) {
        return "image/png";
    }

    if (
        buffer.toString("ascii", 0, 4) === "RIFF" &&
        buffer.toString("ascii", 8, 12) === "WEBP"
    ) {
        return "image/webp";
    }

    return null;
};

const upload = multer({
    storage: multer.memoryStorage(),

    limits: {
        files: MAX_FILES,
        fileSize: MAX_FILE_SIZE,
        fields: ALLOWED_FIELDS.length,
        parts: MAX_FILES + ALLOWED_FIELDS.length
    },

    fileFilter: (req, file, callback) => {
        if (!ALLOWED_MIME_TYPES.includes(file.mimetype)) {
            const error = new Error(
                "Only JPEG, PNG, and WebP showcase images are supported."
            );

            error.statusCode = 400;
            return callback(error);
        }

        callback(null, true);
    }
}).array("images", MAX_FILES);

const createUploadMiddleware = ({ requireImages }) => {
    return (req, res, next) => {
        upload(req, res, (error) => {
            if (error) {
                if (error instanceof multer.MulterError) {
                    error.statusCode = 400;

                    if (error.code === "LIMIT_FILE_SIZE") {
                        error.message =
                            "Each showcase image must be 5 MB or smaller.";
                    }

                    if (error.code === "LIMIT_FILE_COUNT") {
                        error.message =
                            "A showcase can contain no more than 10 images.";
                    }

                    if (error.code === "LIMIT_UNEXPECTED_FILE") {
                        error.message =
                            "Upload images using the images field.";
                    }

                    if (error.code === "LIMIT_FIELD_COUNT") {
                        error.message =
                            "Too many text fields were submitted.";
                    }
                }

                return next(error);
            }

            req.files = req.files || [];
            req.body = req.body || {};

            for (const [field, value] of Object.entries(req.body)) {
                if (!ALLOWED_FIELDS.includes(field)) {
                    const invalidFieldError = new Error(
                        `The ${field} field is not supported.`
                    );

                    invalidFieldError.statusCode = 400;
                    return next(invalidFieldError);
                }

                if (typeof value !== "string") {
                    const invalidFieldError = new Error(
                        `The ${field} field must be a single text value.`
                    );

                    invalidFieldError.statusCode = 400;
                    return next(invalidFieldError);
                }
            }

            if (requireImages && req.files.length === 0) {
                const missingFileError = new Error(
                    "At least one showcase image is required."
                );

                missingFileError.statusCode = 400;
                return next(missingFileError);
            }

            for (const file of req.files) {
                const actualType = detectFileType(file.buffer);

                if (!actualType || actualType !== file.mimetype) {
                    const invalidFileError = new Error(
                        "An uploaded image does not match its declared file type."
                    );

                    invalidFileError.statusCode = 400;
                    return next(invalidFileError);
                }
            }

            next();
        });
    };
};

const uploadWorkShowcaseImages = createUploadMiddleware({
    requireImages: true
});

uploadWorkShowcaseImages.optional = createUploadMiddleware({
    requireImages: false
});

module.exports = uploadWorkShowcaseImages;
