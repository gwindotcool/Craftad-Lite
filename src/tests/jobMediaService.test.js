const getCloudinary = require("../config/cloudinary");

jest.mock("../config/cloudinary", () => jest.fn());

const {
    deleteJobMedia
} = require("../services/jobMediaService");

describe("Job media cleanup service", () => {
    let destroy;

    const media = [
        {
            key: "craftad/jobs/image-one",
            mimeType: "image/jpeg"
        },
        {
            key: "craftad/jobs/video-one",
            mimeType: "video/mp4"
        },
        {
            key: "craftad/jobs/image-two",
            mimeType: "image/png"
        }
    ];

    beforeEach(() => {
        destroy = jest.fn().mockResolvedValue({ result: "ok" });

        getCloudinary.mockReturnValue({
            uploader: { destroy }
        });
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    it("does nothing when there are no files to delete", async () => {
        await expect(deleteJobMedia([])).resolves.toBeUndefined();

        expect(getCloudinary).not.toHaveBeenCalled();
        expect(destroy).not.toHaveBeenCalled();
    });

    it("deletes images and videos using the correct resource types", async () => {
        await deleteJobMedia(media);

        expect(destroy).toHaveBeenCalledTimes(3);

        expect(destroy).toHaveBeenNthCalledWith(
            1,
            "craftad/jobs/image-one",
            { resource_type: "image" }
        );

        expect(destroy).toHaveBeenNthCalledWith(
            2,
            "craftad/jobs/video-one",
            { resource_type: "video" }
        );

        expect(destroy).toHaveBeenNthCalledWith(
            3,
            "craftad/jobs/image-two",
            { resource_type: "image" }
        );
    });

    it("attempts every deletion and reports failures", async () => {
        destroy
            .mockResolvedValueOnce({ result: "ok" })
            .mockRejectedValueOnce(new Error("Cloudinary unavailable"))
            .mockRejectedValueOnce(new Error("Deletion failed"));

        let cleanupError;

        try {
            await deleteJobMedia(media);
        } catch (error) {
            cleanupError = error;
        }

        expect(destroy).toHaveBeenCalledTimes(3);

        expect(cleanupError).toBeInstanceOf(AggregateError);
        expect(cleanupError.message).toContain("2 of 3");

        expect(cleanupError.failedKeys).toEqual([
            "craftad/jobs/video-one",
            "craftad/jobs/image-two"
        ]);

        expect(cleanupError.errors).toHaveLength(2);
    });
});
