const multer = require("multer");

const ALLOWED_MIME_TYPES = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "video/mp4",
    "video/quicktime",
    "video/webm"
];

const upload = multer({
    storage: multer.memoryStorage(),

    limits: {
        files: 5,
        fileSize: 50 * 1024 * 1024,
        fields: 10,
        fieldSize: 1024 * 1024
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

const uploadJobMedia = (req, res, next) => {
    upload(req, res, (error) => {
        if (!error) return next();

        if (error instanceof multer.MulterError) {
            error.statusCode = 400;

            if (error.code === "LIMIT_FILE_SIZE") {
                error.message = "Each uploaded file must be 50 MB or smaller.";
            } else if (error.code === "LIMIT_FILE_COUNT") {
                error.message = "You can upload a maximum of 5 files.";
            }

            return next(error);
        }

        next(error);
    });
};

module.exports = uploadJobMedia;
