require("./setup.js");

process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";

const request = require("supertest");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const app = require("../../app");

const User = require("../models/User");
const Job = require("../models/Job");
const Application = require("../models/Application");
const Conversation = require("../models/Conversation");
const PriceOffer = require("../models/PriceOffer");
const Message = require("../models/Message");

const generateToken = (id, role) =>
    jwt.sign(
        { _id: id, id, userId: id, role },
        process.env.JWT_SECRET
    );

describe("Price offer negotiation integration", () => {
    let customer;
    let artisan;
    let outsider;
    let job;
    let application;
    let conversation;

    let customerToken;
    let artisanToken;
    let outsiderToken;

    const createScenario = async () => {
        customer = await User.create({
            fullName: "Offer Customer",
            email: "offercustomer@test.com",
            password: "password123",
            role: "customer"
        });

        artisan = await User.create({
            fullName: "Offer Artisan",
            email: "offerartisan@test.com",
            password: "password123",
            role: "artisan"
        });

        outsider = await User.create({
            fullName: "Offer Outsider",
            email: "offeroutsider@test.com",
            password: "password123",
            role: "customer"
        });

        customerToken = generateToken(customer._id, "customer");
        artisanToken = generateToken(artisan._id, "artisan");
        outsiderToken = generateToken(outsider._id, "customer");

        job = await Job.create({
            customer: customer._id,
            title: "Electrical wiring repair",
            description: "Repair damaged electrical wiring.",
            category: "electrician",
            budget: 30000,
            location: "Lagos",
            status: "open"
        });

        application = await Application.create({
            artisan: artisan._id,
            job: job._id,
            message: "I can handle this electrical repair.",
            proposedPrice: 20000,
            status: "pending"
        });

        const conversationResponse = await request(app)
            .post("/api/chat/conversations")
            .set("Authorization", `Bearer ${customerToken}`)
            .send({
                applicationId: application._id.toString()
            });

        expect(conversationResponse.status).toBe(200);

        conversation = conversationResponse.body.conversation;
    };

    const submitOffer = (token, amount) =>
        request(app)
            .post(`/api/applications/${application._id}/offers`)
            .set("Authorization", `Bearer ${token}`)
            .send({ amount });

    beforeEach(async () => {
        await createScenario();
    });

    describe("Initial offer", () => {
        it("should allow the artisan to submit the initial offer", async () => {
            const response = await submitOffer(artisanToken, 25000);

            expect(response.status).toBe(201);
            expect(response.body.success).toBe(true);
            expect(response.body.data.amount).toBe(25000);
            expect(response.body.data.status).toBe("pending");

            const savedOffer = await PriceOffer.findOne({
                application: application._id
            });

            expect(savedOffer).not.toBeNull();
            expect(savedOffer.proposedBy.toString()).toBe(
                artisan._id.toString()
            );

            const updatedApplication = await Application.findById(
                application._id
            );

            expect(updatedApplication.status).toBe("negotiating");
            expect(updatedApplication.proposedPrice).toBe(25000);
            expect(updatedApplication.currentOffer.toString()).toBe(
                savedOffer._id.toString()
            );

            const savedMessage = await Message.findOne({
                conversation: conversation._id
            });

            expect(savedMessage).not.toBeNull();
            expect(savedMessage.type).toBe("price_offer");
            expect(savedMessage.priceOffer.toString()).toBe(
                savedOffer._id.toString()
            );
            expect(savedMessage.sender.toString()).toBe(
                artisan._id.toString()
            );
            expect(savedMessage.recipient.toString()).toBe(
                customer._id.toString()
            );

            const updatedConversation = await Conversation.findById(
                conversation._id
            );

            expect(updatedConversation.lastMessage).toBe(
                savedMessage.text
            );
        });

        it("should prevent the customer from submitting the initial offer", async () => {
            const response = await submitOffer(customerToken, 25000);

            expect(response.status).toBe(400);
            expect(response.body.success).toBe(false);

            expect(
                await PriceOffer.countDocuments({
                    application: application._id
                })
            ).toBe(0);

            expect(
                await Message.countDocuments({
                    conversation: conversation._id
                })
            ).toBe(0);
        });
    });

    describe("Counteroffers", () => {
        it("should allow the customer to counter the artisan's offer", async () => {
            const firstResponse = await submitOffer(artisanToken, 25000);

            expect(firstResponse.status).toBe(201);

            const firstOfferId = firstResponse.body.data._id;

            const counterResponse = await submitOffer(
                customerToken,
                22000
            );

            expect(counterResponse.status).toBe(201);
            expect(counterResponse.body.data.amount).toBe(22000);
            expect(counterResponse.body.data.status).toBe("pending");
            expect(counterResponse.body.data.supersedes).toBe(
                firstOfferId
            );

            const firstOffer = await PriceOffer.findById(firstOfferId);

            expect(firstOffer.status).toBe("superseded");

            const secondOffer = await PriceOffer.findById(
                counterResponse.body.data._id
            );

            expect(secondOffer.status).toBe("pending");
            expect(secondOffer.proposedBy.toString()).toBe(
                customer._id.toString()
            );

            const updatedApplication = await Application.findById(
                application._id
            );

            expect(updatedApplication.currentOffer.toString()).toBe(
                secondOffer._id.toString()
            );

            const messages = await Message.find({
                conversation: conversation._id
            }).sort({ createdAt: 1 });

            expect(messages).toHaveLength(2);
            expect(messages.every(
                message => message.type === "price_offer"
            )).toBe(true);
        });
        it("should return the customer's latest counteroffer on the artisan's application", async () => {
            // Artisan submits the initial offer.
            const firstResponse = await submitOffer(artisanToken, 25000);

            expect(firstResponse.status).toBe(201);

            // Customer counters the artisan's offer.
            const counterResponse = await submitOffer(customerToken, 22000);

            expect(counterResponse.status).toBe(201);

            // Artisan retrieves their application.
            const applicationResponse = await request(app)
                .get(`/api/applications/my/${job._id}`)
                .set("Authorization", `Bearer ${artisanToken}`);

            expect(applicationResponse.status).toBe(200);
            expect(applicationResponse.body.success).toBe(true);

            const returnedApplication = applicationResponse.body.application;

            expect(returnedApplication).not.toBeNull();

            // The endpoint must return the latest counteroffer, not the original offer.
            expect(returnedApplication.currentOffer.amount).toBe(22000);
            expect(returnedApplication.currentOffer.status).toBe("pending");

            // The customer must be identified as the proposer.
            expect(returnedApplication.currentOffer.proposedBy._id).toBe(
                customer._id.toString()
            );

            expect(returnedApplication.currentOffer.proposedBy.fullName).toBe(
                "Offer Customer"
            );

            // The original offer must no longer be the active offer.
            expect(returnedApplication.currentOffer._id).toBe(
                counterResponse.body.data._id
            );

            expect(returnedApplication.proposedPrice).toBe(25000);
            expect(returnedApplication.agreedPrice).toBeNull();
        });

        it("should allow the artisan to counter the customer's offer", async () => {
            await submitOffer(artisanToken, 25000);

            const customerCounter = await submitOffer(
                customerToken,
                22000
            );

            expect(customerCounter.status).toBe(201);

            const artisanCounter = await submitOffer(
                artisanToken,
                24000
            );

            expect(artisanCounter.status).toBe(201);
            expect(artisanCounter.body.data.amount).toBe(24000);

            const offers = await PriceOffer.find({
                application: application._id
            }).sort({ createdAt: 1 });

            expect(offers).toHaveLength(3);
            expect(offers[0].status).toBe("superseded");
            expect(offers[1].status).toBe("superseded");
            expect(offers[2].status).toBe("pending");

            expect(
                await PriceOffer.countDocuments({
                    application: application._id,
                    status: "pending"
                })
            ).toBe(1);
        });

        it("should prevent the same participant from submitting consecutive offers", async () => {
            await submitOffer(artisanToken, 25000);

            const response = await submitOffer(
                artisanToken,
                24000
            );

            expect(response.status).toBe(409);

            expect(
                await PriceOffer.countDocuments({
                    application: application._id
                })
            ).toBe(1);
        });
    });

    describe("Validation and authorization", () => {
        it("should reject offers below ₦5,000", async () => {
            const response = await submitOffer(artisanToken, 4000);

            expect(response.status).toBe(400);

            expect(
                await PriceOffer.countDocuments({
                    application: application._id
                })
            ).toBe(0);
        });

        it("should reject a non-numeric offer amount", async () => {
            const response = await submitOffer(
                artisanToken,
                "not-a-number"
            );

            expect(response.status).toBe(400);
        });

        it("should reject an unrelated user", async () => {
            const response = await submitOffer(
                outsiderToken,
                25000
            );

            expect(response.status).toBe(403);

            expect(
                await PriceOffer.countDocuments({
                    application: application._id
                })
            ).toBe(0);
        });

        it("should prevent negotiation after the job is assigned", async () => {
            job.status = "assigned";
            job.assignedArtisan = artisan._id;
            await job.save();

            const response = await submitOffer(
                artisanToken,
                25000
            );

            expect(response.status).toBe(409);
        });
    });

    describe("Offer history", () => {
        it("should return the complete offer history to the customer", async () => {
            await submitOffer(artisanToken, 25000);
            await submitOffer(customerToken, 22000);

            const response = await request(app)
                .get(`/api/applications/${application._id}/offers`)
                .set("Authorization", `Bearer ${customerToken}`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.count).toBe(2);
            expect(response.body.data).toHaveLength(2);
        });

        it("should return the offer history to the artisan", async () => {
            await submitOffer(artisanToken, 25000);

            const response = await request(app)
                .get(`/api/applications/${application._id}/offers`)
                .set("Authorization", `Bearer ${artisanToken}`);

            expect(response.status).toBe(200);
            expect(response.body.count).toBe(1);
        });

        it("should prevent an unrelated user from viewing offer history", async () => {
            const response = await request(app)
                .get(`/api/applications/${application._id}/offers`)
                .set("Authorization", `Bearer ${outsiderToken}`);

            expect(response.status).toBe(403);
        });
    });

    describe("Transaction rollback", () => {
        it("should roll back the offer and message if conversation update fails", async () => {
            const saveSpy = jest
                .spyOn(Conversation.prototype, "save")
                .mockRejectedValueOnce(
                    new Error("Simulated conversation update failure.")
                );

            let response;

            try {
                response = await submitOffer(
                    artisanToken,
                    25000
                );
            } finally {
                saveSpy.mockRestore();
            }

            expect(response.status).toBe(500);

            expect(
                await PriceOffer.countDocuments({
                    application: application._id
                })
            ).toBe(0);

            expect(
                await Message.countDocuments({
                    conversation: conversation._id
                })
            ).toBe(0);

            const unchangedApplication = await Application.findById(
                application._id
            );

            expect(unchangedApplication.status).toBe("pending");
            expect(unchangedApplication.currentOffer).toBeNull();
        });
    });
});
