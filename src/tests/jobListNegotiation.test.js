require("./setup.js");

process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";

const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../../app");

const User = require("../models/User");
const Job = require("../models/Job");
const ArtisanProfile = require("../models/ArtisanProfile");
const Application = require("../models/Application");
const Conversation = require("../models/Conversation");
const PriceOffer = require("../models/PriceOffer");

const generateToken = (id, role) =>
    jwt.sign(
        { _id: id, id, userId: id, role },
        process.env.JWT_SECRET
    );

// Support the common response shapes without hiding a missing jobs array.
const extractJobs = (body) => {
    if (Array.isArray(body.jobs)) return body.jobs;
    if (Array.isArray(body.data?.jobs)) return body.data.jobs;
    if (Array.isArray(body.data)) return body.data;

    throw new Error(
        `Could not find jobs array in response: ${JSON.stringify(body)}`
    );
};

describe("Job lists and private negotiation data", () => {
    let customer;
    let anotherCustomer;
    let artisan;
    let secondArtisan;
    let thirdArtisan;

    let customerToken;
    let anotherCustomerToken;
    let artisanToken;
    let secondArtisanToken;
    let thirdArtisanToken;

    let customerJob;
    let anotherCustomersJob;

    let firstApplication;
    let secondApplication;

    const createArtisanProfile = async (user) => {
        return ArtisanProfile.create({
            user: user._id,
            skills: ["painter"],
            yearsOfExperience: 3,
            bio: "Test artisan profile",
            serviceAreas: ["Lagos"],
            location: {
                type: "Point",
                coordinates: [3.3792, 6.5244]
            }
        });
    };

    const createApplicationWithOffer = async ({
        job,
        artisanUser,
        customerUser,
        amount,
        message
    }) => {
        const application = await Application.create({
            artisan: artisanUser._id,
            job: job._id,
            message,
            proposedPrice: amount,
            status: "negotiating"
        });

        const conversation = await Conversation.create({
            application: application._id,
            job: job._id,
            customer: customerUser._id,
            artisan: artisanUser._id
        });

        const offer = await PriceOffer.create({
            application: application._id,
            conversation: conversation._id,
            proposedBy: artisanUser._id,
            amount,
            status: "pending"
        });

        application.currentOffer = offer._id;
        await application.save();

        return { application, conversation, offer };
    };

    beforeEach(async () => {
        customer = await User.create({
            fullName: "Primary Customer",
            email: "primary-customer@test.com",
            password: "password123",
            role: "customer"
        });

        anotherCustomer = await User.create({
            fullName: "Another Customer",
            email: "another-customer@test.com",
            password: "password123",
            role: "customer"
        });

        artisan = await User.create({
            fullName: "First Artisan",
            email: "first-artisan@test.com",
            password: "password123",
            role: "artisan"
        });

        secondArtisan = await User.create({
            fullName: "Second Artisan",
            email: "second-artisan@test.com",
            password: "password123",
            role: "artisan"
        });

        thirdArtisan = await User.create({
            fullName: "Third Artisan",
            email: "third-artisan@test.com",
            password: "password123",
            role: "artisan"
        });

        await Promise.all([
            createArtisanProfile(artisan),
            createArtisanProfile(secondArtisan),
            createArtisanProfile(thirdArtisan)
        ]);

        customerToken = generateToken(customer._id, "customer");
        anotherCustomerToken = generateToken(
            anotherCustomer._id,
            "customer"
        );
        artisanToken = generateToken(artisan._id, "artisan");
        secondArtisanToken = generateToken(
            secondArtisan._id,
            "artisan"
        );
        thirdArtisanToken = generateToken(
            thirdArtisan._id,
            "artisan"
        );

        customerJob = await Job.create({
            customer: customer._id,
            title: "Paint my house",
            description: "Paint the interior of the house",
            category: "painter",
            budget: 30000,
            location: "Lagos",
            status: "open"
        });

        anotherCustomersJob = await Job.create({
            customer: anotherCustomer._id,
            title: "Another customer's private job",
            description: "A separate test job",
            category: "painter",
            budget: 40000,
            location: "Lagos",
            status: "open"
        });

        const first = await createApplicationWithOffer({
            job: customerJob,
            artisanUser: artisan,
            customerUser: customer,
            amount: 25000,
            message: "I can paint the house."
        });

        const second = await createApplicationWithOffer({
            job: customerJob,
            artisanUser: secondArtisan,
            customerUser: customer,
            amount: 77777,
            message: "I can also handle this job."
        });

        firstApplication = first.application;
        secondApplication = second.application;
    });

    describe("GET /api/job/my-jobs", () => {
        it("should return all applications and their separate latest offers to the job's customer", async () => {
            const response = await request(app)
                .get("/api/job/my-jobs?limit=50")
                .set("Authorization", `Bearer ${customerToken}`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);

            const jobs = extractJobs(response.body);

            const returnedJob = jobs.find(
                job => job._id.toString() === customerJob._id.toString()
            );

            expect(returnedJob).toBeDefined();

            // Both applications must remain separate.
            expect(returnedJob.applications).toHaveLength(2);
            expect(returnedJob.applicationsCount).toBe(2);

            const firstReturnedApplication =
                returnedJob.applications.find(
                    application =>
                        application._id.toString() ===
                        firstApplication._id.toString()
                );

            const secondReturnedApplication =
                returnedJob.applications.find(
                    application =>
                        application._id.toString() ===
                        secondApplication._id.toString()
                );

            expect(firstReturnedApplication.currentOffer.amount).toBe(25000);
            expect(firstReturnedApplication.currentOffer.status).toBe(
                "pending"
            );
            expect(
                firstReturnedApplication.currentOffer.proposedBy.fullName
            ).toBe("First Artisan");

            expect(secondReturnedApplication.currentOffer.amount).toBe(77777);
            expect(secondReturnedApplication.currentOffer.status).toBe(
                "pending"
            );
            expect(
                secondReturnedApplication.currentOffer.proposedBy.fullName
            ).toBe("Second Artisan");

            // A pending offer must not overwrite the customer's original budget.
            expect(returnedJob.budget).toBe(30000);
            expect(returnedJob.agreedPrice ?? null).toBeNull();

            // The customer must not receive another customer's job.
            expect(
                jobs.some(
                    job =>
                        job._id.toString() ===
                        anotherCustomersJob._id.toString()
                )
            ).toBe(false);
        });

        it("should return only jobs belonging to the authenticated customer", async () => {
            const response = await request(app)
                .get("/api/job/my-jobs?limit=50")
                .set("Authorization", `Bearer ${anotherCustomerToken}`);

            expect(response.status).toBe(200);

            const jobs = extractJobs(response.body);

            expect(
                jobs.some(
                    job =>
                        job._id.toString() ===
                        anotherCustomersJob._id.toString()
                )
            ).toBe(true);

            expect(
                jobs.some(
                    job =>
                        job._id.toString() === customerJob._id.toString()
                )
            ).toBe(false);
        });
    });

    describe("GET /api/job/open-jobs", () => {
        it("should return only the authenticated artisan's application and offer", async () => {
            const response = await request(app)
                .get("/api/job/open-jobs?limit=50")
                .set("Authorization", `Bearer ${artisanToken}`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);

            const jobs = extractJobs(response.body);

            const returnedJob = jobs.find(
                job => job._id.toString() === customerJob._id.toString()
            );

            expect(returnedJob).toBeDefined();
            expect(returnedJob.myApplication).toBeDefined();

            expect(returnedJob.myApplication._id.toString()).toBe(
                firstApplication._id.toString()
            );

            expect(returnedJob.myApplication.currentOffer.amount).toBe(
                25000
            );

            expect(
                returnedJob.myApplication.currentOffer.proposedBy.fullName
            ).toBe("First Artisan");

            // The other artisan's application and private offer must not leak.
            const responseText = JSON.stringify(returnedJob);

            expect(responseText).not.toContain("77777");
            expect(responseText).not.toContain("Second Artisan");
            expect(responseText).not.toContain(
                secondApplication._id.toString()
            );

            // Original customer budget remains unchanged.
            expect(returnedJob.budget).toBe(30000);
        });

        it("should return null for an artisan who has not applied", async () => {
            const response = await request(app)
                .get("/api/job/open-jobs?limit=50")
                .set("Authorization", `Bearer ${thirdArtisanToken}`);

            expect(response.status).toBe(200);

            const jobs = extractJobs(response.body);

            const returnedJob = jobs.find(
                job => job._id.toString() === customerJob._id.toString()
            );

            expect(returnedJob).toBeDefined();
            expect(returnedJob.myApplication).toBeNull();

            // Neither existing applicant's private negotiation is exposed.
            const responseText = JSON.stringify(returnedJob);

            expect(responseText).not.toContain("25000");
            expect(responseText).not.toContain("77777");
            expect(responseText).not.toContain("First Artisan");
            expect(responseText).not.toContain("Second Artisan");
        });

        it("should show the second artisan their own offer, not the first artisan's offer", async () => {
            const response = await request(app)
                .get("/api/job/open-jobs?limit=50")
                .set("Authorization", `Bearer ${secondArtisanToken}`);

            expect(response.status).toBe(200);

            const jobs = extractJobs(response.body);

            const returnedJob = jobs.find(
                job => job._id.toString() === customerJob._id.toString()
            );

            expect(returnedJob).toBeDefined();
            expect(returnedJob.myApplication).toBeDefined();

            expect(returnedJob.myApplication._id.toString()).toBe(
                secondApplication._id.toString()
            );

            expect(returnedJob.myApplication.currentOffer.amount).toBe(
                77777
            );

            const responseText = JSON.stringify(returnedJob);

            expect(responseText).not.toContain("25000");
            expect(responseText).not.toContain("First Artisan");
            expect(responseText).not.toContain(
                firstApplication._id.toString()
            );
        });
    });
});
