
require("./setup.js");

process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";

const request = require("supertest");
const app = require("../../app");
const jwt = require("jsonwebtoken");

const User = require("../models/User");
const Job = require("../models/Job");
const Application = require("../models/Application");
const ArtisanProfile = require("../models/ArtisanProfile");
const Wallet = require("../models/Wallet");
const PlatformWallet = require("../models/PlatformWallet");
const Escrow = require("../models/Escrow");
const Transaction = require("../models/Transaction");
const Conversation = require("../models/Conversation");
const Message = require("../models/Message");
const PriceOffer = require("../models/PriceOffer");
// --------------------------------------------------
// 1. TEST CONSTANTS
// --------------------------------------------------

const INITIAL_BALANCE = 100000;
const AGREED_PRICE = 20000;

// --------------------------------------------------
// 2. AUTHENTICATION HELPERS
// --------------------------------------------------

const generateToken = (id, role) => {
    return jwt.sign(
        {
            _id: id,
            id,
            userId: id,
            role
        },
        process.env.JWT_SECRET
    );
};

const authenticatedRequest = (method, url, token) => {
    return request(app)[method](url)
        .set("Authorization", `Bearer ${token}`);
};

// --------------------------------------------------
// 3. TEST SUITE
// --------------------------------------------------

describe("Application Concurrency Protection", () => {
    let client;
    let artisanA;
    let artisanB;

    let clientToken;
    let artisanBToken;


    let job;
    let applicationA;

    // --------------------------------------------------
    // 4. PREPARE TEST DATA BEFORE EACH TEST
    // --------------------------------------------------

    beforeEach(async () => {
        // Create the customer.
        client = await User.create({
            fullName: "Concurrency Client",
            email: "concurrency-client@test.com",
            password: "password",
            role: "customer"
        });

        // Create the first artisan.
        artisanA = await User.create({
            fullName: "Artisan A",
            email: "artisan-a@test.com",
            password: "password",
            role: "artisan"
        });

        // Create the second artisan.
        artisanB = await User.create({
            fullName: "Artisan B",
            email: "artisan-b@test.com",
            password: "password",
            role: "artisan"
        });
        // Create valid profiles for both artisans.

// Acceptance requires an existing ArtisanProfile.
        await ArtisanProfile.create([
            {
                user: artisanA._id,
                skills: ["plumber"],
                yearsOfExperience: 5,
                bio: "Test artisan profile.",
                serviceAreas: ["Lagos"],
                location: {
                    type: "Point",
                    coordinates: [3.3792, 6.5244]
                }
            },
            {
                user: artisanB._id,
                skills: ["plumber"],
                yearsOfExperience: 3,
                bio: "Second test artisan profile.",
                serviceAreas: ["Lagos"],
                location: {
                    type: "Point",
                    coordinates: [3.3800, 6.5250]
                }
            }
        ]);

        // Generate authentication tokens.
        clientToken = generateToken(client._id, client.role);
        artisanBToken = generateToken(artisanB._id, artisanB.role);

        // Give the customer enough money to accept the application.
        await Wallet.create({
            user: client._id,
            balance: INITIAL_BALANCE,
            currency: "NGN"
        });

        // Create an open job.
        job = await Job.create({
            customer: client._id,
            title: "Fix a leaking bathroom pipe",
            description: "Repair the leaking bathroom pipe.",
            category: "plumber",
            budget: AGREED_PRICE,
            location: "Lagos",
            status: "open"
        });

        // Artisan A has already applied.
        applicationA = await Application.create({
            job: job._id,
            artisan: artisanA._id,
            message: "I can fix this plumbing issue.",
            proposedPrice: AGREED_PRICE,
            status: "pending"
        });

// Create the private conversation for this application.
        const conversation = await Conversation.create({
            application: applicationA._id,
            job: job._id,
            customer: client._id,
            artisan: artisanA._id
        });

// Create Artisan A's initial pending price offer.
        const initialOffer = await PriceOffer.create({
            application: applicationA._id,
            conversation: conversation._id,
            proposedBy: artisanA._id,
            amount: AGREED_PRICE,
            status: "pending"
        });

// Link the offer to the application.
        applicationA.currentOffer = initialOffer._id;
        applicationA.status = "negotiating";
        await applicationA.save();
    });
    it("should return the artisan's application with its populated latest price offer", async () => {
        const artisanAToken = generateToken(artisanA._id, artisanA.role);

        const response = await authenticatedRequest(
            "get",
            `/api/applications/my/${job._id}`,
            artisanAToken
        );

        expect(response.status).toBe(200);
        expect(response.body.success).toBe(true);

        const application = response.body.application;

        expect(application).not.toBeNull();
        expect(application._id).toBe(applicationA._id.toString());

        expect(application.artisan._id).toBe(artisanA._id.toString());

        expect(application.currentOffer).not.toBeNull();
        expect(application.currentOffer.amount).toBe(AGREED_PRICE);
        expect(application.currentOffer.status).toBe("pending");

        expect(application.currentOffer.proposedBy._id).toBe(
            artisanA._id.toString()
        );
        expect(application.currentOffer.proposedBy.fullName).toBe("Artisan A");

        expect(application.agreedPrice).toBeNull();
    });
    it("should reject an artisan who applies to the same job twice", async () => {
        const artisanAToken = generateToken(artisanA._id, artisanA.role);

        const response = await authenticatedRequest(
            "post",
            `/api/applications/apply/${job._id}`,
            artisanAToken
        ).send({
            proposedPrice: AGREED_PRICE,
            message: "I want to apply again."
        });

        expect(response.status).toBe(409);
        expect(response.body.success).toBe(false);
        expect(response.body.message).toBe(
            "You have already applied for this job."
        );

        const applications = await Application.find({
            job: job._id,
            artisan: artisanA._id
        });

        expect(applications).toHaveLength(1);
    });
    it("should not report a duplicate Conversation key as an existing application", async () => {
        const duplicateConversationError = Object.assign(
            new Error("Duplicate key in conversations collection"),
            {
                code: 11000,
                keyPattern: { application: 1 },
                keyValue: { application: "duplicate-test-id" }
            }
        );

        const conversationCreateSpy = jest
            .spyOn(Conversation, "create")
            .mockRejectedValueOnce(duplicateConversationError);

        let response;

        try {
            response = await authenticatedRequest(
                "post",
                `/api/applications/apply/${job._id}`,
                artisanBToken
            ).send({
                proposedPrice: AGREED_PRICE,
                message: "I can handle this plumbing job."
            });
        } finally {
            conversationCreateSpy.mockRestore();
        }

        // A Conversation duplicate must not be reported as an
        // existing Application.
        expect(response.status).not.toBe(409);
        expect(response.body.message).not.toBe(
            "You have already applied for this job."
        );

        // The failed transaction must roll back the Application.
        const application = await Application.findOne({
            job: job._id,
            artisan: artisanB._id
        });

        expect(application).toBeNull();
    });
    it("should create the artisan's application message as the first private conversation message", async () => {
        const proposalMessage =
            "I have reviewed your plumbing issue and can handle the repair.";

        const response = await authenticatedRequest(
            "post",
            `/api/applications/apply/${job._id}`,
            artisanBToken
        ).send({
            proposedPrice: AGREED_PRICE,
            message: proposalMessage
        });

        expect(response.status).toBe(201);
        expect(response.body.success).toBe(true);

        const application = await Application.findOne({
            job: job._id,
            artisan: artisanB._id
        });

        expect(application).not.toBeNull();
        expect(application.message).toBe(proposalMessage);
        expect(application.proposedPrice).toBeNull();
        expect(application.agreedPrice).toBeNull();
        expect(application.currentOffer).toBeNull();

        const conversation = await Conversation.findOne({
            application: application._id
        });

        expect(conversation).not.toBeNull();
        expect(conversation.customer.toString()).toBe(
            client._id.toString()
        );
        expect(conversation.artisan.toString()).toBe(
            artisanB._id.toString()
        );

        const messages = await Message.find({
            conversation: conversation._id
        });

        expect(messages).toHaveLength(1);
        expect(messages[0].text).toBe(proposalMessage);
        expect(messages[0].sender.toString()).toBe(
            artisanB._id.toString()
        );
        expect(messages[0].recipient.toString()).toBe(
            client._id.toString()
        );
        expect(messages[0].type).toBe("text");

        expect(conversation.lastMessage).toBe(proposalMessage);
        expect(conversation.lastMessageAt.getTime()).toBe(
            messages[0].createdAt.getTime()
        );

        // The customer must be able to retrieve the opening message.
        const chatResponse = await request(app)
            .get(`/api/chat/conversations/${conversation._id}/messages`)
            .set("Authorization", `Bearer ${clientToken}`);

        expect(chatResponse.status).toBe(200);
        expect(chatResponse.body.messages).toHaveLength(1);
        expect(chatResponse.body.messages[0].text).toBe(proposalMessage);
    });

    // --------------------------------------------------
    // 5. APPLICATION VS ACCEPTANCE CONCURRENCY TEST
    // --------------------------------------------------

    it("should prevent a competing application from remaining pending after another application is accepted", async () => {

        // Request 1: Customer accepts Artisan A's application.
        const acceptPromise = authenticatedRequest(
            "patch",
            `/api/applications/accept/${applicationA._id}`,
            clientToken
        );

        // Request 2: Artisan B attempts to apply for the same job.
        const applyPromise = authenticatedRequest(
            "post",
            `/api/applications/apply/${job._id}`,
            artisanBToken
        ).send({
            proposedPrice: AGREED_PRICE,
            message: "I am also available for this job."
        });

        // Execute both HTTP requests concurrently.
        const [acceptResponse, applyResponse] = await Promise.all([
            acceptPromise,
            applyPromise
        ]);

        // --------------------------------------------------
        // 6. CHECK THE HTTP RESPONSES
        // --------------------------------------------------

        // Acceptance must succeed.
        expect(acceptResponse.statusCode).toBe(200);
        expect(acceptResponse.body.success).toBe(true);

        // Artisan B can either:
        // 1. Be rejected because the job was already assigned.
        // 2. Apply first, then have the application rejected
        //    by the acceptance transaction.
        expect([201, 409]).toContain(applyResponse.statusCode);

        // --------------------------------------------------
        // 7. CHECK THE FINAL JOB STATE
        // --------------------------------------------------

        const updatedJob = await Job.findById(job._id);

        expect(updatedJob.status).toBe("assigned");
        expect(updatedJob.assignedArtisan).toBeTruthy();
        expect(updatedJob.agreedPrice).toBe(AGREED_PRICE);

        // Confirm the assigned profile belongs to Artisan A.
        const assignedProfile = await ArtisanProfile.findOne({
            user: artisanA._id
        });

        expect(assignedProfile).not.toBeNull();

        expect(
            updatedJob.assignedArtisan.toString()
        ).toBe(
            assignedProfile._id.toString()
        );

        // --------------------------------------------------
        // 8. CHECK THE APPLICATION RECORDS
        // --------------------------------------------------

        const updatedApplicationA = await Application.findById(
            applicationA._id
        );

        expect(updatedApplicationA.status).toBe("accepted");

        const applicationB = await Application.findOne({
            job: job._id,
            artisan: artisanB._id
        });

        if (applyResponse.statusCode === 201) {
            // Artisan B applied before the acceptance transaction
            // finished, so the competing application must be rejected.
            expect(applicationB).not.toBeNull();
            expect(applicationB.status).toBe("rejected");
        } else {
            // The job was already assigned when Artisan B tried to apply.
            expect(applicationB).toBeNull();
        }

        // No application for this job should remain pending.
        const pendingApplications = await Application.countDocuments({
            job: job._id,
            status: "pending"
        });

        expect(pendingApplications).toBe(0);

        // --------------------------------------------------
        // 9. CHECK THE CUSTOMER'S WALLET
        // --------------------------------------------------

        const updatedWallet = await Wallet.findOne({
            user: client._id
        });

        expect(updatedWallet.balance).toBe(
            INITIAL_BALANCE - AGREED_PRICE
        );

        // --------------------------------------------------
        // 10. CHECK THE PLATFORM WALLET
        // --------------------------------------------------

        const platformWallet = await PlatformWallet.findOne({
            key: "main"
        });

        expect(platformWallet).not.toBeNull();

        expect(platformWallet.escrowBalance).toBe(
            AGREED_PRICE
        );

        // --------------------------------------------------
        // 11. CHECK THE ESCROW RECORD
        // --------------------------------------------------

        const escrows = await Escrow.find({
            job: job._id
        });

        expect(escrows).toHaveLength(1);
        // Only one financial transaction should exist.
        const transactions = await Transaction.find({
            job: job._id,
            type: "job_payment_escrow"
        });

        expect(transactions).toHaveLength(1);
        expect(transactions[0].amount).toBe(AGREED_PRICE);
        expect(transactions[0].status).toBe("successful");

        expect(escrows[0].amount).toBe(AGREED_PRICE);
        expect(escrows[0].escrowStatus).toBe("HELD");
        expect(escrows[0].paymentStatus).toBe("paid");

    });

    it("should reject an application when the job has already been assigned", async () => {
        // First, the customer accepts Artisan A's application.
        const acceptResponse = await authenticatedRequest(
            "patch",
            `/api/applications/accept/${applicationA._id}`,
            clientToken
        );

        expect(acceptResponse.statusCode).toBe(200);

        // Now Artisan B tries to apply after assignment.
        const applyResponse = await authenticatedRequest(
            "post",
            `/api/applications/apply/${job._id}`,
            artisanBToken
        ).send({
            proposedPrice: AGREED_PRICE,
            message: "I am also available for this job."
        });

        expect(applyResponse.statusCode).toBe(409);

        // Artisan B's application must not exist.
        const applicationB = await Application.findOne({
            job: job._id,
            artisan: artisanB._id
        });

        expect(applicationB).toBeNull();

        // The job must still belong to Artisan A.
        const updatedJob = await Job.findById(job._id);

        expect(updatedJob.status).toBe("assigned");

        const assignedProfile = await ArtisanProfile.findOne({
            user: artisanA._id
        });
        expect(assignedProfile).not.toBeNull();

        expect(updatedJob.assignedArtisan.toString()).toBe(
            assignedProfile._id.toString()
        );

        // The customer must only have been charged once.
        const updatedWallet = await Wallet.findOne({
            user: client._id
        });

        expect(updatedWallet.balance).toBe(
            INITIAL_BALANCE - AGREED_PRICE
        );

        // Only one escrow should exist.
        const escrows = await Escrow.find({
            job: job._id
        });

        expect(escrows).toHaveLength(1);
        // Only one financial transaction should exist.
        const transactions = await Transaction.find({
            job: job._id,
            type: "job_payment_escrow"
        });

        expect(transactions).toHaveLength(1);
        expect(transactions[0].amount).toBe(AGREED_PRICE);
        expect(transactions[0].status).toBe("successful");

    });
});

