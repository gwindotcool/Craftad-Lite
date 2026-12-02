
const multer = require("multer");

const ALLOWED_MIME_TYPES = [
    "image/jpeg",
    "image/png",
    "image/webp"
];

const detectFileType = (buffer) => {
    if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
        return null;
    }

    // JPEG signature
    if (
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff
    ) {
        return "image/jpeg";
    }

    // PNG signature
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

    // WebP signature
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
        files: 1,
        fileSize: 5 * 1024 * 1024,
        fields: 1,
        fieldSize: 1000,
        parts: 2
    },

    fileFilter: (req, file, callback) => {
        if (!ALLOWED_MIME_TYPES.includes(file.mimetype)) {
            const error = new Error(
                "Only JPEG, PNG, and WebP images are supported."
            );

            error.statusCode = 400;
            return callback(error);
        }

        callback(null, true);
    }
}).single("image");

const uploadArtisanImage = (
    req,
    res,
    next,
    missingFileMessage = "A portfolio image is required."
) => {
    upload(req, res, (error) => {
        if (error) {
            if (error instanceof multer.MulterError) {
                error.statusCode = 400;

                if (error.code === "LIMIT_FILE_SIZE") {
                    error.message = "Images must be 5 MB or smaller.";
                }

                if (error.code === "LIMIT_FILE_COUNT") {
                    error.message = "Upload one image at a time.";
                }
            }

            return next(error);
        }

        if (!req.file) {
            const missingFileError = new Error(missingFileMessage);

            missingFileError.statusCode = 400;
            return next(missingFileError);
        }

        const actualType = detectFileType(req.file.buffer);

        if (!actualType || actualType !== req.file.mimetype) {
            const invalidFileError = new Error(
                "The uploaded image does not match its declared file type."
            );

            invalidFileError.statusCode = 400;
            return next(invalidFileError);
        }

        next();
    });
};

module.exports = uploadArtisanImage;
