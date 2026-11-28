
const multer = require("multer");

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB

const ALLOWED_MIME_TYPES = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "application/pdf"
];

// Check the actual binary signature instead of trusting
// the MIME type supplied by the user's browser.
const detectFileType = (buffer) => {
    if (!Buffer.isBuffer(buffer) || buffer.length < 8) {
        return null;
    }

    // JPEG
    if (
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff
    ) {
        return "image/jpeg";
    }

    // PNG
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

    // WebP
    if (
        buffer.toString("ascii", 0, 4) === "RIFF" &&
        buffer.toString("ascii", 8, 12) === "WEBP"
    ) {
        return "image/webp";
    }

    // PDF
    if (buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
        return "application/pdf";
    }

    return null;
};

const upload = multer({
    storage: multer.memoryStorage(),

    limits: {
        files: 1,
        fileSize: MAX_FILE_SIZE,
        fields: 5,
        fieldSize: 5000,
        parts: 6
    },

    fileFilter: (req, file, callback) => {
        if (!ALLOWED_MIME_TYPES.includes(file.mimetype)) {
            const error = new Error(
                "Unsupported document format. Upload a JPEG, PNG, WebP, or PDF file."
            );

            error.statusCode = 400;
            return callback(error);
        }

        callback(null, true);
    }
}).single("document");

const uploadVerificationDocument = (req, res, next) => {
    upload(req, res, (error) => {
        if (error) {
            if (error instanceof multer.MulterError) {
                error.statusCode = 400;

                if (error.code === "LIMIT_FILE_SIZE") {
                    error.message = "Verification documents must not exceed 10 MB.";
                } else if (error.code === "LIMIT_FILE_COUNT") {
                    error.message = "Only one verification document can be uploaded at a time.";
                }

                return next(error);
            }

            return next(error);
        }

        if (!req.file) {
            const missingFileError = new Error(
                "Please upload a verification document."
            );

            missingFileError.statusCode = 400;
            return next(missingFileError);
        }

        const actualType = detectFileType(req.file.buffer);

        if (!actualType || actualType !== req.file.mimetype) {
            const invalidFileError = new Error(
                "The uploaded document does not match its declared file type."
            );

            invalidFileError.statusCode = 400;
            return next(invalidFileError);
        }

        next();
    });
};

module.exports = uploadVerificationDocument;
module.exports.detectFileType = detectFileType;
