require("./setup.js");

process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";

jest.mock("../services/jobMediaService", () => ({
    uploadJobMedia: jest.fn(),
    deleteJobMedia: jest.fn()
}));

const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../../app");

const User = require("../models/User");
const Job = require("../models/Job");

const {
    uploadJobMedia,
    deleteJobMedia
} = require("../services/jobMediaService");

const generateToken = (id, role) =>
    jwt.sign(
        { _id: id, id, userId: id, role },
        process.env.JWT_SECRET
    );

describe("Job creation and media upload", () => {
    let customer;
    let artisan;
    let customerToken;
    let artisanToken;

    const validJob = {
        title: "Repair damaged electrical wiring",
        description: "The wiring in the living room needs inspection and repair.",
        category: "electrician",
        location: "Lagos"
    };

    beforeEach(async () => {
        customer = await User.create({
            fullName: "Media Test Customer",
            email: "media-customer@test.com",
            password: "password123",
            role: "customer"
        });

        artisan = await User.create({
            fullName: "Media Test Artisan",
            email: "media-artisan@test.com",
            password: "password123",
            role: "artisan"
        });

        customerToken = generateToken(customer._id, "customer");
        artisanToken = generateToken(artisan._id, "artisan");

        uploadJobMedia.mockImplementation(async (files = []) =>
            files.map((file, index) => ({
                url: `https://example.com/job-media-${index + 1}`,
                key: `craftad/jobs/test-${index + 1}`,
                mimeType: file.mimetype,
                size: file.size,
                originalName: file.originalname
            }))
        );

        deleteJobMedia.mockResolvedValue(undefined);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    it("creates a job without a customer budget or media", async () => {
        const response = await request(app)
            .post("/api/job/create-job")
            .set("Authorization", `Bearer ${customerToken}`)
            .field("title", validJob.title)
            .field("description", validJob.description)
            .field("category", validJob.category)
            .field("location", validJob.location);

        expect(response.status).toBe(201);
        expect(response.body.success).toBe(true);
        expect(response.body.job.budget).toBeNull();
        expect(response.body.job.media).toEqual([]);

        const savedJob = await Job.findById(response.body.job._id);

        expect(savedJob).not.toBeNull();
        expect(savedJob.budget).toBeNull();
        expect(savedJob.media).toHaveLength(0);
    });

    it("creates a job and saves uploaded media metadata", async () => {
        const response = await request(app)
            .post("/api/job/create-job")
            .set("Authorization", `Bearer ${customerToken}`)
            .field("title", validJob.title)
            .field("description", validJob.description)
            .field("category", validJob.category)
            .field("location", validJob.location)
            .attach("media", Buffer.from("fake image content"), {
                filename: "damaged-wiring.jpg",
                contentType: "image/jpeg"
            });

        expect(response.status).toBe(201);
        expect(uploadJobMedia).toHaveBeenCalledTimes(1);
        expect(uploadJobMedia).toHaveBeenCalledWith(
            expect.arrayContaining([
                expect.objectContaining({
                    originalname: "damaged-wiring.jpg",
                    mimetype: "image/jpeg"
                })
            ])
        );

        expect(response.body.job.media).toHaveLength(1);
        expect(response.body.job.media[0]).toMatchObject({
            url: "https://example.com/job-media-1",
            key: "craftad/jobs/test-1",
            mimeType: "image/jpeg",
            originalName: "damaged-wiring.jpg"
        });

        const savedJob = await Job.findById(response.body.job._id);

        expect(savedJob.media).toHaveLength(1);
        expect(savedJob.media[0].key).toBe("craftad/jobs/test-1");
    });

    it("rejects a customer budget below ₦5,000", async () => {
        const response = await request(app)
            .post("/api/job/create-job")
            .set("Authorization", `Bearer ${customerToken}`)
            .field("title", validJob.title)
            .field("description", validJob.description)
            .field("category", validJob.category)
            .field("location", validJob.location)
            .field("budget", "4999");

        expect(response.status).toBe(400);
        expect(response.body.success).toBe(false);
        expect(uploadJobMedia).not.toHaveBeenCalled();
        expect(await Job.countDocuments()).toBe(0);
    });

    it("rejects an unsupported file type", async () => {
        const response = await request(app)
            .post("/api/job/create-job")
            .set("Authorization", `Bearer ${customerToken}`)
            .field("title", validJob.title)
            .field("description", validJob.description)
            .field("category", validJob.category)
            .field("location", validJob.location)
            .attach("media", Buffer.from("fake executable"), {
                filename: "malicious.exe",
                contentType: "application/octet-stream"
            });

        expect(response.status).toBe(400);
        expect(response.body.success).toBe(false);
        expect(uploadJobMedia).not.toHaveBeenCalled();
        expect(await Job.countDocuments()).toBe(0);
    });

    it("does not allow an artisan to create a customer job", async () => {
        const response = await request(app)
            .post("/api/job/create-job")
            .set("Authorization", `Bearer ${artisanToken}`)
            .field("title", validJob.title)
            .field("description", validJob.description)
            .field("category", validJob.category)
            .field("location", validJob.location);

        expect(response.status).toBe(403);
        expect(uploadJobMedia).not.toHaveBeenCalled();
        expect(await Job.countDocuments()).toBe(0);
    });

    it("does not allow an unauthenticated request to upload media", async () => {
        const response = await request(app)
            .post("/api/job/create-job")
            .field("title", validJob.title)
            .field("description", validJob.description)
            .field("category", validJob.category)
            .field("location", validJob.location)
            .attach("media", Buffer.from("fake image"), {
                filename: "wiring.jpg",
                contentType: "image/jpeg"
            });

        expect(response.status).toBe(401);
        expect(uploadJobMedia).not.toHaveBeenCalled();
        expect(await Job.countDocuments()).toBe(0);
    });

    it("cleans up uploaded media if saving the job fails", async () => {
        const createSpy = jest
            .spyOn(Job, "create")
            .mockRejectedValueOnce(new Error("Simulated database failure"));

        const response = await request(app)
            .post("/api/job/create-job")
            .set("Authorization", `Bearer ${customerToken}`)
            .field("title", validJob.title)
            .field("description", validJob.description)
            .field("category", validJob.category)
            .field("location", validJob.location)
            .attach("media", Buffer.from("fake image"), {
                filename: "wiring.jpg",
                contentType: "image/jpeg"
            });

        expect(response.status).toBe(500);
        expect(deleteJobMedia).toHaveBeenCalledTimes(1);
        expect(deleteJobMedia).toHaveBeenCalledWith(
            expect.arrayContaining([
                expect.objectContaining({
                    key: "craftad/jobs/test-1"
                })
            ])
        );

        createSpy.mockRestore();
    });
});
