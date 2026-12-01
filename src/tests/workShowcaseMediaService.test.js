
const { Writable } = require("stream");
const crypto = require("crypto");

jest.mock("../config/cloudinary", () => jest.fn());

jest.mock("../services/workShowcaseMediaCleanupService", () => ({
    enqueueFailedMediaCleanup: jest.fn().mockResolvedValue(undefined)
}));

const getCloudinary = require("../config/cloudinary");

const {
    enqueueFailedMediaCleanup
} = require("../services/workShowcaseMediaCleanupService");

const {
    uploadWorkShowcaseImages,
    deleteWorkShowcaseMedia,
    generateWorkShowcasePreviewUrl
} = require("../services/workShowcaseMediaService");

describe("Work Showcase Media Service", () => {
    let uploadStream;
    let destroy;
    let privateDownloadUrl;
    let uploadedBuffers;
    let uploadResults;

    const createFile = (name = "showcase.jpg", content) => {
        const buffer = content || Buffer.from([
            0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10,
            0x41, 0x42, 0x43, 0x44
        ]);

        return {
            buffer,
            mimetype: "image/jpeg",
            size: buffer.length,
            originalname: name
        };
    };

    const createCloudinaryResult = (index = 1) => ({
        asset_id: `asset-${index}`,
        public_id: `craftad/work-showcases/image-${index}`,
        resource_type: "image",
        format: "jpg"
    });

    beforeEach(() => {
        jest.clearAllMocks();

        uploadedBuffers = [];
        uploadResults = [];

        uploadStream = jest.fn((options, callback) => {
            const chunks = [];
            uploadedBuffers.push(chunks);

            return new Writable({
                write(chunk, encoding, done) {
                    chunks.push(Buffer.from(chunk));
                    done();
                },

                final(done) {
                    const nextResult = uploadResults.shift();

                    if (nextResult instanceof Error) {
                        callback(nextResult);
                    } else {
                        callback(null, nextResult);
                    }

                    done();
                }
            });
        });

        destroy = jest.fn().mockResolvedValue({ result: "ok" });

        privateDownloadUrl = jest.fn(
            () => "https://res.cloudinary.com/example/private-image"
        );

        getCloudinary.mockReturnValue({
            uploader: {
                upload_stream: uploadStream,
                destroy
            },
            utils: {
                private_download_url: privateDownloadUrl
            }
        });
    });

    describe("uploadWorkShowcaseImages", () => {
        it("uploads authenticated images and returns secure metadata with SHA-256 hashes", async () => {
            const fileOne = createFile("first.jpg");
            const fileTwo = createFile(
                "second.jpg",
                Buffer.from([
                    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10,
                    0x45, 0x46, 0x47, 0x48
                ])
            );

            uploadResults.push(
                createCloudinaryResult(1),
                createCloudinaryResult(2)
            );

            const result = await uploadWorkShowcaseImages([
                fileOne,
                fileTwo
            ]);

            expect(uploadStream).toHaveBeenCalledTimes(2);

            expect(uploadStream).toHaveBeenNthCalledWith(
                1,
                {
                    folder: "craftad/work-showcases",
                    resource_type: "image",
                    type: "authenticated"
                },
                expect.any(Function)
            );

            expect(uploadStream).toHaveBeenNthCalledWith(
                2,
                {
                    folder: "craftad/work-showcases",
                    resource_type: "image",
                    type: "authenticated"
                },
                expect.any(Function)
            );

            expect(Buffer.concat(uploadedBuffers[0])).toEqual(
                fileOne.buffer
            );

            expect(Buffer.concat(uploadedBuffers[1])).toEqual(
                fileTwo.buffer
            );

            expect(result).toHaveLength(2);

            expect(result[0]).toEqual({
                assetId: "asset-1",
                publicId: "craftad/work-showcases/image-1",
                resourceType: "image",
                format: "jpg",
                mimeType: "image/jpeg",
                size: fileOne.size,
                sha256: crypto
                    .createHash("sha256")
                    .update(fileOne.buffer)
                    .digest("hex")
            });

            expect(result[1].sha256).toBe(
                crypto
                    .createHash("sha256")
                    .update(fileTwo.buffer)
                    .digest("hex")
            );
        });

        it("cleans up an uploaded asset when Cloudinary returns invalid metadata", async () => {
            uploadResults.push({
                public_id: "craftad/work-showcases/incomplete-image",
                resource_type: "image",
                format: "jpg"
            });

            await expect(
                uploadWorkShowcaseImages([createFile()])
            ).rejects.toThrow(
                "Cloudinary returned incomplete or unsupported showcase image metadata."
            );

            expect(destroy).toHaveBeenCalledTimes(1);
            expect(destroy).toHaveBeenCalledWith(
                "craftad/work-showcases/incomplete-image",
                {
                    resource_type: "image",
                    type: "authenticated",
                    invalidate: true
                }
            );
        });

        it("preserves the metadata error and reports cleanup failure", async () => {
            uploadResults.push({
                public_id: "craftad/work-showcases/orphaned-image",
                resource_type: "image",
                format: "unsupported"
            });

            destroy.mockRejectedValueOnce(
                new Error("Cloudinary deletion failed")
            );

            let uploadError;

            try {
                await uploadWorkShowcaseImages([createFile()]);
            } catch (error) {
                uploadError = error;
            }

            expect(uploadError).toBeInstanceOf(Error);
            expect(uploadError.message).toBe(
                "Cloudinary returned incomplete or unsupported showcase image metadata."
            );
            expect(uploadError.cleanupFailedPublicIds).toEqual([
                "craftad/work-showcases/orphaned-image"
            ]);

            expect(enqueueFailedMediaCleanup).toHaveBeenCalledWith([
                "craftad/work-showcases/orphaned-image"
            ]);
        });

        it("cleans up previously uploaded images when a later upload fails", async () => {
            uploadResults.push(
                createCloudinaryResult(1),
                new Error("Cloudinary upload failed")
            );

            await expect(
                uploadWorkShowcaseImages([
                    createFile("first.jpg"),
                    createFile("second.jpg")
                ])
            ).rejects.toThrow("Cloudinary upload failed");

            expect(uploadStream).toHaveBeenCalledTimes(2);

            expect(destroy).toHaveBeenCalledTimes(1);

            expect(destroy).toHaveBeenCalledWith(
                "craftad/work-showcases/image-1",
                {
                    resource_type: "image",
                    type: "authenticated",
                    invalidate: true
                }
            );
        });

        it("reports cleanup failures without hiding the original upload error", async () => {
            uploadResults.push(
                createCloudinaryResult(1),
                new Error("Original upload failure")
            );

            destroy.mockRejectedValueOnce(
                new Error("Cloudinary deletion failure")
            );

            let uploadError;

            try {
                await uploadWorkShowcaseImages([
                    createFile("first.jpg"),
                    createFile("second.jpg")
                ]);
            } catch (error) {
                uploadError = error;
            }

            expect(uploadError).toBeInstanceOf(Error);
            expect(uploadError.message).toBe(
                "Original upload failure"
            );

            expect(uploadError.cleanupFailedPublicIds).toEqual([
                "craftad/work-showcases/image-1"
            ]);

            expect(enqueueFailedMediaCleanup).toHaveBeenCalledWith([
                "craftad/work-showcases/image-1"
            ]);
        });
    });

    describe("deleteWorkShowcaseMedia", () => {
        it("does nothing when the media list is empty", async () => {
            await expect(
                deleteWorkShowcaseMedia([])
            ).resolves.toBeUndefined();

            expect(getCloudinary).not.toHaveBeenCalled();
            expect(destroy).not.toHaveBeenCalled();
        });

        it("deletes every asset as authenticated Cloudinary media", async () => {
            await deleteWorkShowcaseMedia([
                {
                    publicId: "craftad/work-showcases/one"
                },
                {
                    publicId: "craftad/work-showcases/two"
                }
            ]);

            expect(destroy).toHaveBeenCalledTimes(2);

            expect(destroy).toHaveBeenNthCalledWith(
                1,
                "craftad/work-showcases/one",
                {
                    resource_type: "image",
                    type: "authenticated",
                    invalidate: true
                }
            );

            expect(destroy).toHaveBeenNthCalledWith(
                2,
                "craftad/work-showcases/two",
                {
                    resource_type: "image",
                    type: "authenticated",
                    invalidate: true
                }
            );
        });

        it("accepts an already-deleted Cloudinary asset", async () => {
            destroy.mockResolvedValueOnce({ result: "not found" });

            await expect(
                deleteWorkShowcaseMedia([
                    { publicId: "already-deleted-image" }
                ])
            ).resolves.toBeUndefined();
        });

        it("reports unexpected fulfilled Cloudinary deletion results", async () => {
            destroy.mockResolvedValueOnce({ result: "error" });

            let cleanupError;

            try {
                await deleteWorkShowcaseMedia([
                    { publicId: "image-with-unconfirmed-deletion" }
                ]);
            } catch (error) {
                cleanupError = error;
            }

            expect(cleanupError).toBeInstanceOf(AggregateError);
            expect(cleanupError.failedPublicIds).toEqual([
                "image-with-unconfirmed-deletion"
            ]);
        });

        it("attempts every deletion and reports failed public IDs", async () => {
            destroy
                .mockResolvedValueOnce({ result: "ok" })
                .mockRejectedValueOnce(
                    new Error("Deletion failed")
                )
                .mockRejectedValueOnce(
                    new Error("Cloudinary unavailable")
                );

            let cleanupError;

            try {
                await deleteWorkShowcaseMedia([
                    { publicId: "image-one" },
                    { publicId: "image-two" },
                    { publicId: "image-three" }
                ]);
            } catch (error) {
                cleanupError = error;
            }

            expect(destroy).toHaveBeenCalledTimes(3);

            expect(cleanupError).toBeInstanceOf(AggregateError);

            expect(cleanupError.failedPublicIds).toEqual([
                "image-two",
                "image-three"
            ]);

            expect(cleanupError.errors).toHaveLength(2);
        });
    });

    describe("generateWorkShowcasePreviewUrl", () => {
        it("generates a temporary authenticated preview URL", () => {
            const before = Math.floor(Date.now() / 1000);

            const result = generateWorkShowcasePreviewUrl({
                publicId: "craftad/work-showcases/private-image",
                resourceType: "image",
                format: "jpg"
            });

            const after = Math.floor(Date.now() / 1000);

            expect(result).toBe(
                "https://res.cloudinary.com/example/private-image"
            );

            expect(privateDownloadUrl).toHaveBeenCalledTimes(1);

            const [publicId, format, options] =
                privateDownloadUrl.mock.calls[0];

            expect(publicId).toBe(
                "craftad/work-showcases/private-image"
            );

            expect(format).toBe("jpg");

            expect(options).toEqual({
                resource_type: "image",
                type: "authenticated",
                expires_at: expect.any(Number)
            });

            expect(options.expires_at).toBeGreaterThanOrEqual(
                before + 300
            );

            expect(options.expires_at).toBeLessThanOrEqual(
                after + 300
            );
        });
    });
});
