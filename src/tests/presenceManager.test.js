
require("./setup.js");

process.env.NODE_ENV = "test";

const mongoose = require("mongoose");
const User = require("../models/User");
const Conversation = require("../models/Conversation");
const presenceManager = require("../sockets/presenceManager");

describe("Presence manager", () => {
    let customer;
    let artisan;
    let outsider;
    let conversation;
    let emittedEvents;

    const createSocket = (userId, socketId) => ({
        id: socketId,
        user: { userId: String(userId) },
        data: {},
        join: jest.fn(),
        leave: jest.fn(),
        emit: jest.fn(),
    });

    const createIO = () => ({
        to: jest.fn((room) => ({
            emit: jest.fn((event, payload) => {
                emittedEvents.push({ room, event, payload });
            }),
        })),
    });

    beforeEach(async () => {
        emittedEvents = [];

        customer = await User.create({
            fullName: "Presence Customer",
            email: `customer-${new mongoose.Types.ObjectId()}@test.com`,
            password: "password123",
            role: "customer",
        });

        artisan = await User.create({
            fullName: "Presence Artisan",
            email: `artisan-${new mongoose.Types.ObjectId()}@test.com`,
            password: "password123",
            role: "artisan",
        });

        outsider = await User.create({
            fullName: "Presence Outsider",
            email: `outsider-${new mongoose.Types.ObjectId()}@test.com`,
            password: "password123",
            role: "customer",
        });

        conversation = await Conversation.create({
            application: new mongoose.Types.ObjectId(),
            job: new mongoose.Types.ObjectId(),
            customer: customer._id,
            artisan: artisan._id,
        });
    });

    it("should allow a participant to subscribe and receive the other participant's offline status", async () => {
        const io = createIO();
        const customerSocket = createSocket(customer._id, "customer-socket");

        const lastSeen = new Date("2026-11-10T12:00:00.000Z");

        await User.updateOne(
            { _id: artisan._id },
            { $set: { lastSeen } }
        );

        await presenceManager.subscribeToConversation(
            io,
            customerSocket,
            conversation._id.toString()
        );

        expect(customerSocket.join).toHaveBeenCalledWith(
            `conversation:${conversation._id}`
        );

        expect(customerSocket.emit).toHaveBeenCalledWith(
            "presence_snapshot",
            expect.objectContaining({
                conversationId: conversation._id.toString(),
                userId: artisan._id.toString(),
                isOnline: false,
                lastSeen: expect.any(Date),
            })
        );

        presenceManager.unsubscribeFromConversation(
            customerSocket,
            conversation._id.toString()
        );
    });

    it("should reject a user who is not a conversation participant", async () => {
        const io = createIO();
        const outsiderSocket = createSocket(outsider._id, "outsider-socket");

        await presenceManager.subscribeToConversation(
            io,
            outsiderSocket,
            conversation._id.toString()
        );

        expect(outsiderSocket.join).not.toHaveBeenCalled();

        expect(outsiderSocket.emit).toHaveBeenCalledWith(
            "presence_error",
            {
                message: "You are not a participant in this conversation",
            }
        );
    });

    it("should notify a subscribed participant when the other participant comes online", async () => {
        const io = createIO();

        const customerSocket = createSocket(customer._id, "customer-socket");
        const artisanSocket = createSocket(artisan._id, "artisan-socket");

        await presenceManager.subscribeToConversation(
            io,
            customerSocket,
            conversation._id.toString()
        );

        presenceManager.registerSocket(io, artisanSocket);

        expect(emittedEvents).toContainEqual({
            room: `conversation:${conversation._id}`,
            event: "user_presence_changed",
            payload: {
                conversationId: conversation._id.toString(),
                userId: artisan._id.toString(),
                isOnline: true,
                lastSeen: null,
            },
        });

        await presenceManager.handleDisconnect(io, artisanSocket);

        presenceManager.unsubscribeFromConversation(
            customerSocket,
            conversation._id.toString()
        );
    });

    it("should keep a user online until their final socket disconnects", async () => {
        const io = createIO();

        const customerSocket = createSocket(
            customer._id,
            "customer-socket"
        );

        const firstSocket = createSocket(
            artisan._id,
            "artisan-tab-one"
        );

        const secondSocket = createSocket(
            artisan._id,
            "artisan-tab-two"
        );

        await presenceManager.subscribeToConversation(
            io,
            customerSocket,
            conversation._id.toString()
        );

        presenceManager.registerSocket(io, firstSocket);
        presenceManager.registerSocket(io, secondSocket);

        await presenceManager.handleDisconnect(io, firstSocket);

        const afterFirstDisconnect = await User.findById(artisan._id);

        expect(afterFirstDisconnect.lastSeen).toBeNull();

        const offlineEventsAfterFirstDisconnect = emittedEvents.filter(
            (item) =>
                item.event === "user_presence_changed" &&
                item.payload.userId === artisan._id.toString() &&
                item.payload.isOnline === false
        );

        expect(offlineEventsAfterFirstDisconnect).toHaveLength(0);

        await presenceManager.handleDisconnect(io, secondSocket);

        const afterFinalDisconnect = await User.findById(artisan._id);

        expect(afterFinalDisconnect.lastSeen).toEqual(expect.any(Date));

        const offlineEventsAfterFinalDisconnect = emittedEvents.filter(
            (item) =>
                item.event === "user_presence_changed" &&
                item.payload.userId === artisan._id.toString() &&
                item.payload.isOnline === false
        );

        expect(offlineEventsAfterFinalDisconnect).toHaveLength(1);

        presenceManager.unsubscribeFromConversation(
            customerSocket,
            conversation._id.toString()
        );
    });

    it("should reject an invalid conversation ID", async () => {
        const io = createIO();
        const customerSocket = createSocket(customer._id, "customer-socket");

        await presenceManager.subscribeToConversation(
            io,
            customerSocket,
            "not-a-valid-id"
        );

        expect(customerSocket.join).not.toHaveBeenCalled();

        expect(customerSocket.emit).toHaveBeenCalledWith(
            "presence_error",
            { message: "Invalid conversation ID" }
        );
    });
});
