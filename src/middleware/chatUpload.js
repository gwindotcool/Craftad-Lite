
const multer = require("multer");

const ALLOWED_MIME_TYPES = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "video/mp4",
    "video/quicktime",
    "video/webm"
];

// Identify the actual file format using its binary signature.
const detectFileType = (buffer) => {
    if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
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
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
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

    // MP4 / QuickTime
    if (buffer.toString("ascii", 4, 8) === "ftyp") {
        return "video/mp4";
    }

    // WebM
    if (
        buffer[0] === 0x1a &&
        buffer[1] === 0x45 &&
        buffer[2] === 0xdf &&
        buffer[3] === 0xa3
    ) {
        return "video/webm";
    }

    return null;
};

const upload = multer({
    storage: multer.memoryStorage(),

    limits: {
        files: 5,
        fileSize: 50 * 1024 * 1024,
        fields: 1,
        fieldSize: 5000,
        parts: 6
    },

    fileFilter: (req, file, callback) => {
        if (!ALLOWED_MIME_TYPES.includes(file.mimetype)) {
            const error = new Error(
                "Unsupported file type. Upload JPEG, PNG, WebP, MP4, MOV, or WebM files."
            );

            error.statusCode = 400;
            return callback(error);
        }

        callback(null, true);
    }
}).array("media", 5);

const uploadChatMedia = (req, res, next) => {
    upload(req, res, (error) => {
        if (error) {
            if (error instanceof multer.MulterError) {
                let message = error.message;

                if (error.code === "LIMIT_FILE_SIZE") {
                    message = "Each uploaded file must be 50 MB or smaller.";
                } else if (error.code === "LIMIT_FILE_COUNT") {
                    message = "You can upload a maximum of 5 files.";
                } else if (error.code === "LIMIT_FIELD_COUNT") {
                    message = "Too many text fields were submitted.";
                } else if (error.code === "LIMIT_PART_COUNT") {
                    message = "Too many form parts were submitted.";
                }

                return res.status(400).json({
                    success: false,
                    message
                });
            }

            return res.status(error.statusCode || 400).json({
                success: false,
                message: error.message || "File upload failed."
            });
        }

        // Validate actual file contents after Multer has read them.
        for (const file of req.files || []) {
            const actualType = detectFileType(file.buffer);

            const isMp4OrMov =
                actualType === "video/mp4" &&
                ["video/mp4", "video/quicktime"].includes(file.mimetype);

            if (
                !actualType ||
                (actualType !== file.mimetype && !isMp4OrMov)
            ) {
                return res.status(400).json({
                    success: false,
                    message: `The file "${file.originalname}" does not match its declared file type.`
                });
            }
        }

        next();
    });
};

module.exports = uploadChatMedia;
