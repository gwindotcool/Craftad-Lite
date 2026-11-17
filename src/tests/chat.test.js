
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
const Message = require("../models/Message");
const {uploadChatAttachments, deleteChatMedia, generateChatMediaUrl} = require("../services/chatMediaService")

const generateToken = (id, role) =>
    jwt.sign(
        { _id: id, id, userId: id, role },
        process.env.JWT_SECRET
    );
jest.mock("../services/chatMediaService", () => ({
    uploadChatAttachments: jest.fn(),
    deleteChatMedia: jest.fn().mockResolvedValue(undefined),
    generateChatMediaUrl: jest.fn(
        (media) => `https://test-cloudinary.example/${media.publicId}`
    )
}));
describe("Chat and conversation integration", () => {
    let customer;
    let artisan;
    let outsider;
    let job;
    let application;
    let customerToken;
    let artisanToken;
    let outsiderToken;
    let conversation;

    const createScenario = async () => {
        customer = await User.create({
            fullName: "Chat Customer",
            email: "chatcustomer@test.com",
            password: "password123",
            role: "customer"
        });

        artisan = await User.create({
            fullName: "Chat Artisan",
            email: "chatartisan@test.com",
            password: "password123",
            role: "artisan"
        });

        outsider = await User.create({
            fullName: "Outside User",
            email: "outsider@test.com",
            password: "password123",
            role: "customer"
        });

        customerToken = generateToken(customer._id, "customer");
        artisanToken = generateToken(artisan._id, "artisan");
        outsiderToken = generateToken(outsider._id, "customer");

        job = await Job.create({
            customer: customer._id,
            title: "Repair electrical wiring",
            description: "Test job for chat",
            category: "electrician",
            budget: 20000,
            location: "Lagos",
            status: "open"
        });

        application = await Application.create({
            artisan: artisan._id,
            job: job._id,
            message: "I can handle this job.",
            proposedPrice: 20000,
            status: "pending"
        });
    };

    const createConversation = async () => {
        const response = await request(app)
            .post("/api/chat/conversations")
            .set("Authorization", `Bearer ${customerToken}`)
            .send({
                applicationId: application._id.toString()
            });

        expect(response.status).toBe(200);

        conversation = response.body.conversation;

        return response;
    };

    beforeEach(async () => {
        jest.clearAllMocks();
        uploadChatAttachments.mockResolvedValue([]);
        deleteChatMedia.mockResolvedValue(undefined);

        generateChatMediaUrl.mockImplementation(
            (media) =>
                `https://test-cloudinary.example/${media.publicId}`
        );

        await createScenario();
    });

    describe("Get or create conversation", () => {
        it("should create a conversation for an applicant before job assignment", async () => {
            const response = await createConversation();

            expect(response.body.success).toBe(true);
            expect(response.body.conversation).toBeDefined();
            // The conversation should include populated participant details.
            expect(response.body.conversation.customer.fullName).toBe("Chat Customer");
            expect(response.body.conversation.customer.role).toBe("customer");

            expect(response.body.conversation.artisan.fullName).toBe("Chat Artisan");
            expect(response.body.conversation.artisan.role).toBe("artisan");

            // The application should also include its populated artisan.
            expect(response.body.conversation.application.artisan.fullName).toBe(
                "Chat Artisan"
            );

            const savedConversation = await Conversation.findOne({
                application: application._id
            });

            expect(savedConversation).not.toBeNull();
            expect(savedConversation.customer.toString()).toBe(
                customer._id.toString()
            );
            expect(savedConversation.artisan.toString()).toBe(
                artisan._id.toString()
            );

            const unchangedJob = await Job.findById(job._id);

            expect(unchangedJob.status).toBe("open");
            expect(unchangedJob.assignedArtisan).toBeNull();
        });

        it("should return the existing conversation instead of creating duplicates", async () => {
            await createConversation();

            const secondResponse = await request(app)
                .post("/api/chat/conversations")
                .set("Authorization", `Bearer ${artisanToken}`)
                .send({
                    applicationId: application._id.toString()
                });

            expect(secondResponse.status).toBe(200);

            const conversations = await Conversation.find({
                application: application._id
            });

            expect(conversations).toHaveLength(1);
            expect(secondResponse.body.conversation._id).toBe(
                conversation._id.toString()
            );
        });

        it("should prevent an unrelated user from opening a conversation", async () => {
            const response = await request(app)
                .post("/api/chat/conversations")
                .set("Authorization", `Bearer ${outsiderToken}`)
                .send({
                    applicationId: application._id.toString()
                });

            expect(response.status).toBe(403);

            expect(
                await Conversation.countDocuments({
                    application: application._id
                })
            ).toBe(0);
        });
        it("should reject an invalid application ID", async () => {
            const response = await request(app)
                .post("/api/chat/conversations")
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ applicationId: "invalid-id" });

            expect(response.statusCode).toBe(400);
            expect(response.body.success).toBe(false);
        });

        it("should keep conversations separate for artisans applying to the same job", async () => {
            // First artisan opens their conversation.
            await createConversation();

            const firstConversationId = conversation._id.toString();

            // Create a second artisan applying to the same job.
            const secondArtisan = await User.create({
                fullName: "Second Chat Artisan",
                email: "secondartisan@test.com",
                password: "password123",
                role: "artisan"
            });

            const secondArtisanToken = generateToken(
                secondArtisan._id,
                "artisan"
            );

            const secondApplication = await Application.create({
                artisan: secondArtisan._id,
                job: job._id,
                message: "I can also handle this job.",
                proposedPrice: 22000,
                status: "pending"
            });

            // Second artisan opens their own conversation.
            const secondResponse = await request(app)
                .post("/api/chat/conversations")
                .set("Authorization", `Bearer ${secondArtisanToken}`)
                .send({
                    applicationId: secondApplication._id.toString()
                });

            expect(secondResponse.status).toBe(200);

            const secondConversationId =
                secondResponse.body.conversation._id;

            // Each artisan must have a different conversation.
            expect(secondConversationId).not.toBe(firstConversationId);

            // First artisan sends a private message.
            const firstMessageResponse = await request(app)
                .post(`/api/chat/conversations/${firstConversationId}/messages`)
                .set("Authorization", `Bearer ${artisanToken}`)
                .send({ text: "Message for the customer from artisan one." });

            expect(firstMessageResponse.status).toBe(201);

            // Second artisan must not read the first artisan's conversation.
            const unauthorizedResponse = await request(app)
                .get(`/api/chat/conversations/${firstConversationId}/messages`)
                .set("Authorization", `Bearer ${secondArtisanToken}`);

            expect(unauthorizedResponse.status).toBe(403);

            // Second artisan sends a message in their own conversation.
            const secondMessageResponse = await request(app)
                .post(`/api/chat/conversations/${secondConversationId}/messages`)
                .set("Authorization", `Bearer ${secondArtisanToken}`)
                .send({ text: "Message for the customer from artisan two." });

            expect(secondMessageResponse.status).toBe(201);

            // Each conversation must contain only its own message.
            const firstMessages = await Message.find({
                conversation: firstConversationId
            });

            const secondMessages = await Message.find({
                conversation: secondConversationId
            });

            expect(firstMessages).toHaveLength(1);
            expect(secondMessages).toHaveLength(1);

            expect(firstMessages[0].text).toBe(
                "Message for the customer from artisan one."
            );

            expect(secondMessages[0].text).toBe(
                "Message for the customer from artisan two."
            );
        });


    });

    describe("Get user conversations", () => {
        it("should return conversations belonging to the logged-in participant", async () => {
            await createConversation();

            const customerResponse = await request(app)
                .get("/api/chat/conversations")
                .set("Authorization", `Bearer ${customerToken}`);

            expect(customerResponse.status).toBe(200);
            expect(customerResponse.body.count).toBe(1);
            const customerConversation = customerResponse.body.conversations[0];

            expect(customerConversation.customer.fullName).toBe("Chat Customer");
            expect(customerConversation.artisan.fullName).toBe("Chat Artisan");
            expect(customerConversation.application).toHaveProperty("currentOffer");

            const artisanResponse = await request(app)
                .get("/api/chat/conversations")
                .set("Authorization", `Bearer ${artisanToken}`);

            expect(artisanResponse.status).toBe(200);
            expect(artisanResponse.body.count).toBe(1);
            const artisanConversation = artisanResponse.body.conversations[0];

            expect(artisanConversation.customer.fullName).toBe("Chat Customer");
            expect(artisanConversation.artisan.fullName).toBe("Chat Artisan");

            const outsiderResponse = await request(app)
                .get("/api/chat/conversations")
                .set("Authorization", `Bearer ${outsiderToken}`);

            expect(outsiderResponse.status).toBe(200);
            expect(outsiderResponse.body.count).toBe(0);
        });
    });
    describe("Get conversation messages", () => {
        it("should mark incoming messages as read and notify their original sender", async () => {
            await createConversation();

            const incomingMessageOne = await Message.create({
                conversation: conversation._id,
                job: job._id,
                sender: artisan._id,
                recipient: customer._id,
                text: "First message from artisan.",
                isRead: false
            });

            const incomingMessageTwo = await Message.create({
                conversation: conversation._id,
                job: job._id,
                sender: artisan._id,
                recipient: customer._id,
                text: "Second message from artisan.",
                isRead: false
            });

            const outgoingMessage = await Message.create({
                conversation: conversation._id,
                job: job._id,
                sender: customer._id,
                recipient: artisan._id,
                text: "Reply from customer.",
                isRead: false
            });

            // Mock Socket.IO so we can verify the read receipt.
            const previousIo = app.get("io");
            const emit = jest.fn();
            const to = jest.fn(() => ({ emit }));

            app.set("io", { to });

            try {
                const response = await request(app)
                    .get(
                        `/api/chat/conversations/${conversation._id}/messages`
                    )
                    .set("Authorization", `Bearer ${customerToken}`);

                expect(response.status).toBe(200);
                expect(response.body.success).toBe(true);
                expect(response.body.messages).toHaveLength(3);

                // Incoming messages should now be read.
                const savedIncomingOne = await Message.findById(
                    incomingMessageOne._id
                );

                const savedIncomingTwo = await Message.findById(
                    incomingMessageTwo._id
                );

                expect(savedIncomingOne.isRead).toBe(true);
                expect(savedIncomingTwo.isRead).toBe(true);

                // The customer's own message must remain unchanged.
                const savedOutgoing = await Message.findById(
                    outgoingMessage._id
                );

                expect(savedOutgoing.isRead).toBe(false);

                // The original sender should receive the read receipt privately.
                expect(to).toHaveBeenCalledWith(
                    `user:${artisan._id.toString()}`
                );

                expect(emit).toHaveBeenCalledWith(
                    "messages_read",
                    expect.objectContaining({
                        conversationId: conversation._id.toString(),
                        messageIds: expect.arrayContaining([
                            incomingMessageOne._id.toString(),
                            incomingMessageTwo._id.toString()
                        ]),
                        readBy: customer._id.toString(),
                        readAt: expect.any(Date)
                    })
                );
            } finally {
                app.set("io", previousIo || null);
            }
        });

        it("should not mark messages as read when an outsider requests the conversation", async () => {
            await createConversation();

            const incomingMessage = await Message.create({
                conversation: conversation._id,
                job: job._id,
                sender: artisan._id,
                recipient: customer._id,
                text: "Private conversation message.",
                isRead: false
            });

            const response = await request(app)
                .get(
                    `/api/chat/conversations/${conversation._id}/messages`
                )
                .set("Authorization", `Bearer ${outsiderToken}`);

            expect(response.status).toBe(403);

            const savedMessage = await Message.findById(
                incomingMessage._id
            );

            expect(savedMessage.isRead).toBe(false);
        });
    });
    describe("Unread message count", () => {
        it("should count incoming unread messages for the logged-in user", async () => {
            await createConversation();

            await request(app)
                .post(`/api/chat/conversations/${conversation._id}/messages`)
                .set("Authorization", `Bearer ${artisanToken}`)
                .send({ text: "A message for the customer." });

            const customerResponse = await request(app)
                .get("/api/chat/unread-count")
                .set("Authorization", `Bearer ${customerToken}`);

            expect(customerResponse.status).toBe(200);
            expect(customerResponse.body.unreadCount).toBe(1);

            const artisanResponse = await request(app)
                .get("/api/chat/unread-count")
                .set("Authorization", `Bearer ${artisanToken}`);

            expect(artisanResponse.status).toBe(200);
            expect(artisanResponse.body.unreadCount).toBe(0);
        });

        it("should not count messages sent by the logged-in user as unread", async () => {
            await createConversation();

            const sendResponse = await request(app)
                .post(`/api/chat/conversations/${conversation._id}/messages`)
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ text: "Hello, this is my own message." });

            expect(sendResponse.status).toBe(201);

            const unreadResponse = await request(app)
                .get("/api/chat/unread-count")
                .set("Authorization", `Bearer ${customerToken}`);

            expect(unreadResponse.status).toBe(200);
            expect(unreadResponse.body.unreadCount).toBe(0);
        });
    });

    describe("Conversation messages", () => {
        it("should allow the artisan to send a message before job assignment", async () => {
            await createConversation();

            const response = await request(app)
                .post(
                    `/api/chat/conversations/${conversation._id}/messages`
                )
                .set("Authorization", `Bearer ${artisanToken}`)
                .send({
                    text: "I have reviewed the job details."
                });

            expect(response.status).toBe(201);
            expect(response.body.success).toBe(true);

            const savedMessage = await Message.findOne({
                conversation: conversation._id
            });

            expect(savedMessage).not.toBeNull();
            expect(savedMessage.sender.toString()).toBe(
                artisan._id.toString()
            );
            expect(savedMessage.recipient.toString()).toBe(
                customer._id.toString()
            );
            expect(savedMessage.job.toString()).toBe(job._id.toString());

            const unchangedJob = await Job.findById(job._id);

            expect(unchangedJob.status).toBe("open");
        });
        it("should reject an invalid conversation ID when sending messages", async () => {
            const response = await request(app)
                .post("/api/chat/conversations/invalid-id/messages")
                .set("Authorization", `Bearer ${customerToken}`)
                .send({ text: "Hello" });

            expect(response.statusCode).toBe(400);
            expect(response.body.success).toBe(false);
        });

        it("should prevent an unrelated user from reading messages", async () => {
            await createConversation();

            const response = await request(app)
                .get(
                    `/api/chat/conversations/${conversation._id}/messages`
                )
                .set("Authorization", `Bearer ${outsiderToken}`);

            expect(response.status).toBe(403);
        });

        it("should prevent an unrelated user from sending messages", async () => {
            await createConversation();

            const response = await request(app)
                .post(
                    `/api/chat/conversations/${conversation._id}/messages`
                )
                .set("Authorization", `Bearer ${outsiderToken}`)
                .send({
                    text: "Unauthorized message"
                });

            expect(response.status).toBe(403);

            expect(
                await Message.countDocuments({
                    conversation: conversation._id
                })
            ).toBe(0);
        });

        it("should reject empty messages", async () => {
            await createConversation();

            const response = await request(app)
                .post(
                    `/api/chat/conversations/${conversation._id}/messages`
                )
                .set("Authorization", `Bearer ${customerToken}`)
                .send({
                    text: "   "
                });

            expect(response.status).toBe(400);
        });

        it("should paginate messages within a conversation", async () => {
            await createConversation();

            for (let i = 1; i <= 3; i++) {
                await Message.create({
                    conversation: conversation._id,
                    job: job._id,
                    sender: customer._id,
                    recipient: artisan._id,
                    type: "text",
                    text: `Test message ${i}`
                });
            }

            const response = await request(app)
                .get(
                    `/api/chat/conversations/${conversation._id}/messages?page=1&limit=2`
                )
                .set("Authorization", `Bearer ${customerToken}`);

            expect(response.status).toBe(200);
            expect(response.body.totalMessages).toBe(3);
            expect(response.body.totalPages).toBe(2);
            expect(response.body.messages).toHaveLength(2);
        });

        it("should prevent messages in a closed conversation", async () => {
            await createConversation();

            await Conversation.findByIdAndUpdate(
                conversation._id,
                { isClosed: true }
            );

            const response = await request(app)
                .post(
                    `/api/chat/conversations/${conversation._id}/messages`
                )
                .set("Authorization", `Bearer ${customerToken}`)
                .send({
                    text: "Can you still see this?"
                });

            expect(response.status).toBe(400);
        });
        it("should reject an invalid conversation ID when retrieving messages", async () => {
            const response = await request(app)
                .get("/api/chat/conversations/invalid-id/messages")
                .set("Authorization", `Bearer ${customerToken}`);

            expect(response.statusCode).toBe(400);
            expect(response.body.success).toBe(false);
        });

        it("should roll back the message if updating the conversation fails", async () => {
            await createConversation();

            const conversationId = conversation._id.toString();

            const saveSpy = jest
                .spyOn(Conversation.prototype, "save")
                .mockRejectedValueOnce(
                    new Error("Simulated conversation update failure.")
                );

            let response;

            try {
                response = await request(app)
                    .post(`/api/chat/conversations/${conversationId}/messages`)
                    .set("Authorization", `Bearer ${artisanToken}`)
                    .send({ text: "This message should not be saved." });
            } finally {
                saveSpy.mockRestore();
            }

            expect(response.status).toBe(500);

            const savedMessages = await Message.find({
                conversation: conversationId
            });

            expect(savedMessages).toHaveLength(0);

            const updatedConversation = await Conversation.findById(conversationId);

            expect(updatedConversation.lastMessage).toBe("");
        });


    });

    describe("Chat media messages", () => {
        const imageBuffer = Buffer.from([
            0xff, 0xd8, 0xff, 0xe0,
            0x00, 0x10, 0x4a, 0x46,
            0x49, 0x46, 0x00, 0x01
        ]);

        const videoBuffer = Buffer.from([
            0x00, 0x00, 0x00, 0x18,
            0x66, 0x74, 0x79, 0x70,
            0x69, 0x73, 0x6f, 0x6d,
            0x00, 0x00, 0x00, 0x00
        ]);

        const imageMetadata = {
            publicId: "craftad/chat/test-image",
            resourceType: "image",
            format: "jpg",
            mimeType: "image/jpeg",
            size: imageBuffer.length,
            originalName: "test-image.jpg"
        };

        beforeEach(async () => {
            await createConversation();
        });

        it("should allow a conversation participant to upload an image", async () => {
            uploadChatAttachments.mockResolvedValue([imageMetadata]);

            const response = await request(app)
                .post(`/api/chat/conversations/${conversation._id}/media`)
                .set("Authorization", `Bearer ${artisanToken}`)
                .field("text", "Here is the image.")
                .attach("media", imageBuffer, {
                    filename: "test-image.jpg",
                    contentType: "image/jpeg"
                });

            expect(response.status).toBe(201);
            expect(response.body.success).toBe(true);

            expect(uploadChatAttachments).toHaveBeenCalledTimes(1);

            const savedMessage = await Message.findOne({
                conversation: conversation._id,
                type: "media"
            });

            expect(savedMessage).not.toBeNull();
            expect(savedMessage.sender.toString()).toBe(
                artisan._id.toString()
            );
            expect(savedMessage.recipient.toString()).toBe(
                customer._id.toString()
            );
            expect(savedMessage.text).toBe("Here is the image.");

            expect(savedMessage.media).toHaveLength(1);
            expect(savedMessage.media[0].publicId).toBe(
                imageMetadata.publicId
            );

            expect(response.body.data.media[0].url).toBe(
                `https://test-cloudinary.example/${imageMetadata.publicId}`
            );

            const updatedConversation = await Conversation.findById(
                conversation._id
            );

            expect(updatedConversation.lastMessage).toBe(
                "Here is the image."
            );
        });

        it("should reject media uploads from users outside the conversation", async () => {
            const response = await request(app)
                .post(`/api/chat/conversations/${conversation._id}/media`)
                .set("Authorization", `Bearer ${outsiderToken}`)
                .attach("media", imageBuffer, {
                    filename: "test-image.jpg",
                    contentType: "image/jpeg"
                });

            expect(response.status).toBe(403);
            expect(uploadChatAttachments).not.toHaveBeenCalled();
        });

        it("should reject files whose binary content does not match their MIME type", async () => {
            const invalidBuffer = Buffer.from(
                "This is not actually a JPEG image."
            );

            const response = await request(app)
                .post(`/api/chat/conversations/${conversation._id}/media`)
                .set("Authorization", `Bearer ${artisanToken}`)
                .attach("media", invalidBuffer, {
                    filename: "fake-image.jpg",
                    contentType: "image/jpeg"
                });

            expect(response.status).toBe(400);
            expect(uploadChatAttachments).not.toHaveBeenCalled();
        });

        it("should return media URLs only to authorized conversation participants", async () => {
            await Message.create({
                conversation: conversation._id,
                job: job._id,
                sender: artisan._id,
                recipient: customer._id,
                type: "media",
                text: "Private image",
                media: [imageMetadata]
            });

            generateChatMediaUrl.mockClear();

            const customerResponse = await request(app)
                .get(`/api/chat/conversations/${conversation._id}/messages`)
                .set("Authorization", `Bearer ${customerToken}`);

            expect(customerResponse.status).toBe(200);

            const mediaMessage = customerResponse.body.messages.find(
                (message) => message.type === "media"
            );

            expect(mediaMessage).toBeDefined();
            expect(mediaMessage.media[0].url).toBe(
                `https://test-cloudinary.example/${imageMetadata.publicId}`
            );

            generateChatMediaUrl.mockClear();

            const outsiderResponse = await request(app)
                .get(`/api/chat/conversations/${conversation._id}/messages`)
                .set("Authorization", `Bearer ${outsiderToken}`);

            expect(outsiderResponse.status).toBe(403);
            expect(generateChatMediaUrl).not.toHaveBeenCalled();
        });

        it("should delete uploaded media if the database transaction fails", async () => {
            uploadChatAttachments.mockResolvedValue([imageMetadata]);

            const saveSpy = jest
                .spyOn(Conversation.prototype, "save")
                .mockRejectedValueOnce(
                    new Error("Simulated conversation update failure.")
                );

            let response;

            try {
                response = await request(app)
                    .post(`/api/chat/conversations/${conversation._id}/media`)
                    .set("Authorization", `Bearer ${artisanToken}`)
                    .attach("media", imageBuffer, {
                        filename: "test-image.jpg",
                        contentType: "image/jpeg"
                    });
            } finally {
                saveSpy.mockRestore();
            }

            expect(response.status).toBe(500);
            expect(uploadChatAttachments).toHaveBeenCalledTimes(1);
            expect(deleteChatMedia).toHaveBeenCalledWith([imageMetadata]);

            expect(
                await Message.countDocuments({
                    conversation: conversation._id,
                    type: "media"
                })
            ).toBe(0);
        });

        it("should allow a conversation participant to upload a video", async () => {
            const videoMetadata = {
                publicId: "craftad/chat/test-video",
                resourceType: "video",
                format: "mp4",
                mimeType: "video/mp4",
                size: videoBuffer.length,
                originalName: "test-video.mp4"
            };

            uploadChatAttachments.mockResolvedValue([videoMetadata]);

            const response = await request(app)
                .post(`/api/chat/conversations/${conversation._id}/media`)
                .set("Authorization", `Bearer ${artisanToken}`)
                .field("text", "Here is the video.")
                .attach("media", videoBuffer, {
                    filename: "test-video.mp4",
                    contentType: "video/mp4"
                });

            expect(response.status).toBe(201);
            expect(response.body.success).toBe(true);

            const savedMessage = await Message.findOne({
                conversation: conversation._id,
                type: "media"
            });

            expect(savedMessage).not.toBeNull();
            expect(savedMessage.media).toHaveLength(1);
            expect(savedMessage.media[0].resourceType).toBe("video");
            expect(savedMessage.media[0].format).toBe("mp4");

            expect(response.body.data.media[0].url).toContain(
                videoMetadata.publicId
            );
        });

    });

});
