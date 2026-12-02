jest.mock("../models/ArtisanProfile", () => ({
    findOneAndUpdate: jest.fn(),
    findOne: jest.fn(),
    exists: jest.fn(),
    updateOne: jest.fn()
}));

jest.mock("../models/ArtisanMedia", () => ({
    create: jest.fn(),
    find: jest.fn(),
    findOne: jest.fn(),
    deleteOne: jest.fn()
}));

jest.mock("../services/artisanMediaService", () => ({
    uploadPortfolioImage: jest.fn(),
    deletePortfolioImage: jest.fn(),
    uploadProfilePhoto: jest.fn(),
    deleteProfilePhoto: jest.fn(),
    uploadCoverPhoto: jest.fn(),
    deleteCoverPhoto: jest.fn()
}));

const ArtisanProfile = require("../models/ArtisanProfile");
const ArtisanMedia = require("../models/ArtisanMedia");

const {
    uploadPortfolioImage,
    deletePortfolioImage,
    uploadProfilePhoto,
    deleteProfilePhoto,
    uploadCoverPhoto,
    deleteCoverPhoto
} = require("../services/artisanMediaService");

const controller = require("../controllers/artisanMediaController");

const ARTISAN_ID = "64a000000000000000000001";
const OTHER_ARTISAN_ID = "64a000000000000000000002";
const MEDIA_ID = "64a000000000000000000003";

const uploadedImage = {
    publicId: "craftad/artisan-portfolio/test-image",
    url: "https://res.cloudinary.com/demo/image/upload/test-image.jpg",
    resourceType: "image",
    format: "jpg",
    mimeType: "image/jpeg",
    size: 1024
};

const createResponse = () => {
    const res = {};

    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);

    return res;
};

const createUploadRequest = (overrides = {}) => ({
    user: { id: ARTISAN_ID },
    body: {},
    file: {
        buffer: Buffer.from("test-image"),
        mimetype: "image/jpeg",
        originalname: "work.jpg",
        size: 1024
    },
    ...overrides
});

const createDeleteRequest = (overrides = {}) => ({
    user: { id: ARTISAN_ID },
    params: { mediaId: MEDIA_ID },
    ...overrides
});

describe("Artisan portfolio media controller", () => {
    beforeEach(() => {
        jest.clearAllMocks();

        ArtisanProfile.findOneAndUpdate.mockResolvedValue({
            portfolioMediaCount: 1
        });

        ArtisanProfile.exists.mockResolvedValue(true);
        ArtisanProfile.updateOne.mockResolvedValue({
            acknowledged: true,
            modifiedCount: 1
        });

        ArtisanMedia.create.mockResolvedValue({
            _id: MEDIA_ID,
            artisan: ARTISAN_ID,
            ...uploadedImage
        });

        ArtisanMedia.findOne.mockResolvedValue({
            _id: MEDIA_ID,
            artisan: ARTISAN_ID,
            ...uploadedImage
        });

        ArtisanMedia.deleteOne.mockResolvedValue({
            deletedCount: 1
        });
        ArtisanProfile.findOne.mockResolvedValue(null);

        uploadCoverPhoto.mockResolvedValue({
            publicId: "craftad/artisan-cover-photos/test-cover",
            url: "https://res.cloudinary.com/demo/image/upload/test-cover.jpg"
        });

        deleteCoverPhoto.mockResolvedValue({ result: "ok" });

        uploadPortfolioImage.mockResolvedValue(uploadedImage);
        deletePortfolioImage.mockResolvedValue(undefined);

        jest.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe("uploadPortfolioImage", () => {
        it("uploads an image and saves its metadata", async () => {
            const req = createUploadRequest();
            const res = createResponse();

            await controller.uploadPortfolioImage(req, res);

            expect(ArtisanProfile.findOneAndUpdate).toHaveBeenCalledWith(
                expect.objectContaining({
                    user: ARTISAN_ID
                }),
                {
                    $inc: { portfolioMediaCount: 1 }
                },
                { new: true }
            );

            expect(uploadPortfolioImage).toHaveBeenCalledWith(req.file);

            expect(ArtisanMedia.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    artisan: ARTISAN_ID,
                    publicId: uploadedImage.publicId,
                    url: uploadedImage.url,
                    caption: "",
                    position: 0
                })
            );

            expect(res.status).toHaveBeenCalledWith(201);

            expect(res.json).toHaveBeenCalledWith(
                expect.objectContaining({
                    success: true,
                    media: expect.any(Object)
                })
            );
        });

        it("trims the caption before saving it", async () => {
            const req = createUploadRequest({
                body: { caption: "  Kitchen renovation  " }
            });

            const res = createResponse();

            await controller.uploadPortfolioImage(req, res);

            expect(ArtisanMedia.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    caption: "Kitchen renovation"
                })
            );

            expect(res.status).toHaveBeenCalledWith(201);
        });

        it("rejects captions longer than 300 characters", async () => {
            const req = createUploadRequest({
                body: { caption: "a".repeat(301) }
            });

            const res = createResponse();

            await controller.uploadPortfolioImage(req, res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(ArtisanProfile.findOneAndUpdate).not.toHaveBeenCalled();
            expect(uploadPortfolioImage).not.toHaveBeenCalled();
        });

        it("returns 404 when the artisan profile does not exist", async () => {
            ArtisanProfile.findOneAndUpdate.mockResolvedValue(null);
            ArtisanProfile.exists.mockResolvedValue(false);

            const res = createResponse();

            await controller.uploadPortfolioImage(
                createUploadRequest(),
                res
            );

            expect(res.status).toHaveBeenCalledWith(404);
            expect(uploadPortfolioImage).not.toHaveBeenCalled();
        });

        it("rejects uploads when the portfolio already contains ten images", async () => {
            ArtisanProfile.findOneAndUpdate.mockResolvedValue(null);
            ArtisanProfile.exists.mockResolvedValue(true);

            const res = createResponse();

            await controller.uploadPortfolioImage(
                createUploadRequest(),
                res
            );

            expect(res.status).toHaveBeenCalledWith(400);
            expect(uploadPortfolioImage).not.toHaveBeenCalled();
            expect(ArtisanMedia.create).not.toHaveBeenCalled();
        });

        it("releases the reserved slot when Cloudinary upload fails", async () => {
            uploadPortfolioImage.mockRejectedValue(
                new Error("Cloudinary unavailable")
            );

            const res = createResponse();

            await controller.uploadPortfolioImage(
                createUploadRequest(),
                res
            );

            expect(ArtisanProfile.updateOne).toHaveBeenCalledWith(
                { user: ARTISAN_ID },
                { $inc: { portfolioMediaCount: -1 } }
            );

            expect(ArtisanMedia.create).not.toHaveBeenCalled();
            expect(res.status).toHaveBeenCalledWith(500);
        });

        it("cleans up the Cloudinary image and releases the slot when database saving fails", async () => {
            ArtisanMedia.create.mockRejectedValue(
                new Error("Database unavailable")
            );

            const res = createResponse();

            await controller.uploadPortfolioImage(
                createUploadRequest(),
                res
            );

            expect(deletePortfolioImage).toHaveBeenCalledWith(uploadedImage);

            expect(ArtisanProfile.updateOne).toHaveBeenCalledWith(
                { user: ARTISAN_ID },
                { $inc: { portfolioMediaCount: -1 } }
            );

            expect(res.status).toHaveBeenCalledWith(500);
        });
    });

    describe("deletePortfolioImage", () => {
        it("deletes the artisan's image and decrements the counter", async () => {
            const res = createResponse();

            await controller.deletePortfolioImage(
                createDeleteRequest(),
                res
            );

            expect(ArtisanMedia.findOne).toHaveBeenCalledWith({
                _id: MEDIA_ID,
                artisan: ARTISAN_ID
            });

            expect(ArtisanMedia.deleteOne).toHaveBeenCalledWith({
                _id: MEDIA_ID,
                artisan: ARTISAN_ID
            });

            expect(ArtisanProfile.updateOne).toHaveBeenCalledWith(
                {
                    user: ARTISAN_ID,
                    portfolioMediaCount: { $gt: 0 }
                },
                { $inc: { portfolioMediaCount: -1 } }
            );

            expect(deletePortfolioImage).toHaveBeenCalledWith(
                expect.objectContaining({
                    publicId: uploadedImage.publicId
                })
            );

            expect(res.status).toHaveBeenCalledWith(200);
        });

        it("rejects invalid media IDs", async () => {
            const res = createResponse();

            await controller.deletePortfolioImage(
                createDeleteRequest({
                    params: { mediaId: "invalid-id" }
                }),
                res
            );

            expect(res.status).toHaveBeenCalledWith(400);
            expect(ArtisanMedia.findOne).not.toHaveBeenCalled();
        });

        it("does not allow an artisan to delete another artisan's image", async () => {
            ArtisanMedia.findOne.mockResolvedValue(null);

            const res = createResponse();

            await controller.deletePortfolioImage(
                createDeleteRequest(),
                res
            );

            expect(ArtisanMedia.findOne).toHaveBeenCalledWith({
                _id: MEDIA_ID,
                artisan: ARTISAN_ID
            });

            expect(ArtisanMedia.deleteOne).not.toHaveBeenCalled();
            expect(ArtisanProfile.updateOne).not.toHaveBeenCalled();
            expect(deletePortfolioImage).not.toHaveBeenCalled();

            expect(res.status).toHaveBeenCalledWith(404);
        });

        it("does not decrement the counter when another request already deleted the image", async () => {
            ArtisanMedia.deleteOne.mockResolvedValue({
                deletedCount: 0
            });

            const res = createResponse();

            await controller.deletePortfolioImage(
                createDeleteRequest(),
                res
            );

            expect(res.status).toHaveBeenCalledWith(404);
            expect(ArtisanProfile.updateOne).not.toHaveBeenCalled();
            expect(deletePortfolioImage).not.toHaveBeenCalled();
        });

        it("reports successful database deletion when Cloudinary cleanup fails", async () => {
            deletePortfolioImage.mockRejectedValue(
                new Error("Cloudinary unavailable")
            );

            const res = createResponse();

            await controller.deletePortfolioImage(
                createDeleteRequest(),
                res
            );

            expect(ArtisanMedia.deleteOne).toHaveBeenCalled();
            expect(ArtisanProfile.updateOne).toHaveBeenCalled();

            expect(res.status).toHaveBeenCalledWith(200);

            expect(res.json).toHaveBeenCalledWith(
                expect.objectContaining({
                    success: true,
                    cleanupPending: true
                })
            );
        });
    });
    describe("getMyPortfolio", () => {
        const createPortfolioQuery = (media) => ({
            sort: jest.fn().mockReturnThis(),
            select: jest.fn().mockReturnThis(),
            lean: jest.fn().mockResolvedValue(media)
        });

        it("returns only the logged-in artisan's portfolio images", async () => {
            const media = [
                {
                    _id: MEDIA_ID,
                    url: uploadedImage.url,
                    caption: "Kitchen renovation",
                    position: 0,
                    uploadedAt: new Date("2026-11-20")
                }
            ];

            const query = createPortfolioQuery(media);
            ArtisanMedia.find.mockReturnValue(query);

            const res = createResponse();

            await controller.getMyPortfolio({
                user: { id: ARTISAN_ID }
            }, res);

            expect(ArtisanMedia.find).toHaveBeenCalledWith({
                artisan: ARTISAN_ID
            });

            expect(query.sort).toHaveBeenCalledWith({
                position: 1,
                uploadedAt: 1,
                _id: 1
            });

            expect(query.select).toHaveBeenCalledWith(
                "_id url caption position uploadedAt"
            );

            expect(res.status).toHaveBeenCalledWith(200);

            expect(res.json).toHaveBeenCalledWith({
                success: true,
                media,
                count: 1
            });
        });

        it("returns an empty portfolio when the artisan has no images", async () => {
            const query = createPortfolioQuery([]);
            ArtisanMedia.find.mockReturnValue(query);

            const res = createResponse();

            await controller.getMyPortfolio({
                user: { id: ARTISAN_ID }
            }, res);

            expect(res.status).toHaveBeenCalledWith(200);

            expect(res.json).toHaveBeenCalledWith({
                success: true,
                media: [],
                count: 0
            });
        });

        it("returns 500 when portfolio retrieval fails", async () => {
            ArtisanMedia.find.mockImplementation(() => {
                throw new Error("Database unavailable");
            });

            const res = createResponse();

            await controller.getMyPortfolio({
                user: { id: ARTISAN_ID }
            }, res);

            expect(res.status).toHaveBeenCalledWith(500);

            expect(res.json).toHaveBeenCalledWith({
                success: false,
                message: "Unable to retrieve portfolio images."
            });
        });
    });
    describe("artisan cover photo controller", () => {
        const newCoverPhoto = {
            publicId: "craftad/artisan-cover-photos/test-cover",
            url: "https://res.cloudinary.com/demo/image/upload/test-cover.jpg"
        };

        const createProfile = (coverPhoto = null) => ({
            coverPhoto: coverPhoto || {
                publicId: null,
                url: null
            },
            save: jest.fn().mockResolvedValue(true)
        });

        beforeEach(() => {
            jest.clearAllMocks();

            uploadCoverPhoto.mockResolvedValue(newCoverPhoto);
            deleteCoverPhoto.mockResolvedValue({ result: "ok" });

            jest.spyOn(console, "error").mockImplementation(() => {});
        });

        afterEach(() => {
            jest.restoreAllMocks();
        });

        it("uploads a cover photo and saves its metadata", async () => {
            const profile = createProfile();
            ArtisanProfile.findOne.mockResolvedValue(profile);

            const req = createUploadRequest();
            const res = createResponse();

            await controller.uploadCoverPhoto(req, res);

            expect(ArtisanProfile.findOne).toHaveBeenCalledWith({
                user: ARTISAN_ID
            });
            expect(uploadCoverPhoto).toHaveBeenCalledWith(req.file);
            expect(profile.coverPhoto).toEqual(newCoverPhoto);
            expect(profile.save).toHaveBeenCalledTimes(1);
            expect(res.status).toHaveBeenCalledWith(200);
            expect(res.json).toHaveBeenCalledWith(
                expect.objectContaining({
                    success: true,
                    coverPhoto: { url: newCoverPhoto.url }
                })
            );
        });

        it("deletes the previous cover after a successful replacement", async () => {
            const oldCover = {
                publicId: "craftad/artisan-cover-photos/old-cover",
                url: "https://res.cloudinary.com/demo/image/upload/old-cover.jpg"
            };

            const profile = createProfile(oldCover);
            ArtisanProfile.findOne.mockResolvedValue(profile);

            const req = createUploadRequest();
            const res = createResponse();

            await controller.uploadCoverPhoto(req, res);

            expect(profile.save).toHaveBeenCalledTimes(1);
            expect(deleteCoverPhoto).toHaveBeenCalledWith(oldCover);
            expect(res.status).toHaveBeenCalledWith(200);
        });

        it("cleans up the new upload when saving the profile fails", async () => {
            const profile = createProfile();
            profile.save.mockRejectedValue(new Error("Database failure"));

            ArtisanProfile.findOne.mockResolvedValue(profile);

            const req = createUploadRequest();
            const res = createResponse();

            await controller.uploadCoverPhoto(req, res);

            expect(deleteCoverPhoto).toHaveBeenCalledWith(newCoverPhoto);
            expect(res.status).toHaveBeenCalledWith(500);
        });

        it("returns cleanupPending when deleting the old cover fails", async () => {
            const oldCover = {
                publicId: "craftad/artisan-cover-photos/old-cover",
                url: "https://res.cloudinary.com/demo/image/upload/old-cover.jpg"
            };

            const profile = createProfile(oldCover);
            ArtisanProfile.findOne.mockResolvedValue(profile);

            deleteCoverPhoto.mockRejectedValue(
                new Error("Cloudinary unavailable")
            );

            const req = createUploadRequest();
            const res = createResponse();

            await controller.uploadCoverPhoto(req, res);

            expect(profile.coverPhoto).toEqual(newCoverPhoto);
            expect(res.status).toHaveBeenCalledWith(200);
            expect(res.json).toHaveBeenCalledWith(
                expect.objectContaining({
                    success: true,
                    cleanupPending: true
                })
            );
        });

        it("removes the cover photo from the profile", async () => {
            const oldCover = {
                publicId: "craftad/artisan-cover-photos/old-cover",
                url: "https://res.cloudinary.com/demo/image/upload/old-cover.jpg"
            };

            const profile = createProfile(oldCover);
            ArtisanProfile.findOne.mockResolvedValue(profile);

            const req = createDeleteRequest();
            const res = createResponse();

            await controller.deleteCoverPhoto(req, res);

            expect(profile.coverPhoto).toEqual({
                publicId: null,
                url: null
            });
            expect(profile.save).toHaveBeenCalledTimes(1);
            expect(deleteCoverPhoto).toHaveBeenCalledWith(oldCover);
            expect(res.status).toHaveBeenCalledWith(200);
        });

        it("returns 404 when no cover photo exists", async () => {
            const profile = createProfile();
            ArtisanProfile.findOne.mockResolvedValue(profile);

            const req = createDeleteRequest();
            const res = createResponse();

            await controller.deleteCoverPhoto(req, res);

            expect(profile.save).not.toHaveBeenCalled();
            expect(deleteCoverPhoto).not.toHaveBeenCalled();
            expect(res.status).toHaveBeenCalledWith(404);
        });
    });
});
