
const mongoose = require("mongoose");
const User = require("../models/User");
const Conversation = require("../models/Conversation");

// userId -> Set of active socket IDs
const connectedUsers = new Map();

// userId -> conversationId -> Set of that user's socket IDs
const conversationSubscriptions = new Map();

// conversationId -> Set of socket IDs subscribed to that conversation
const conversationSubscribers = new Map();

// conversationId -> Set of the two authorized participant IDs
const conversationParticipants = new Map();

const getUserSockets = (userId) => {
    if (!connectedUsers.has(userId)) {
        connectedUsers.set(userId, new Set());
    }

    return connectedUsers.get(userId);
};

const broadcastPresence = (io, userId, isOnline, lastSeen = null) => {
    // Notify every active conversation where this user is a participant
    // and at least one socket is listening for presence.
    for (const [conversationId, participants] of conversationParticipants) {
        const subscribers = conversationSubscribers.get(conversationId);

        if (!participants.has(userId) || !subscribers?.size) {
            continue;
        }

        io.to(`conversation:${conversationId}`).emit("user_presence_changed", {
            conversationId,
            userId,
            isOnline,
            lastSeen,
        });
    }
};

const registerSocket = (io, socket) => {
    const userId = String(socket.user.userId);
    const userSockets = getUserSockets(userId);

    const wasOffline = userSockets.size === 0;

    userSockets.add(socket.id);

    if (wasOffline) {
        broadcastPresence(io, userId, true, null);
    }
};

const subscribeToConversation = async (io, socket, conversationId) => {
    const userId = String(socket.user.userId);

    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        return socket.emit("presence_error", {
            message: "Invalid conversation ID",
        });
    }

    const conversation = await Conversation.findById(conversationId)
        .select("customer artisan")
        .lean();

    if (!conversation) {
        return socket.emit("presence_error", {
            message: "Conversation not found",
        });
    }

    const customerId = String(conversation.customer);
    const artisanId = String(conversation.artisan);

    if (userId !== customerId && userId !== artisanId) {
        return socket.emit("presence_error", {
            message: "You are not a participant in this conversation",
        });
    }

    const normalizedConversationId = String(conversation._id);
    const roomName = `conversation:${normalizedConversationId}`;

    if (!socket.data.presenceConversations) {
        socket.data.presenceConversations = new Set();
    }

    // Do not register the same socket twice.
    if (!socket.data.presenceConversations.has(normalizedConversationId)) {
        socket.join(roomName);
        socket.data.presenceConversations.add(normalizedConversationId);

        if (!conversationSubscribers.has(normalizedConversationId)) {
            conversationSubscribers.set(normalizedConversationId, new Set());
        }

        conversationSubscribers.get(normalizedConversationId).add(socket.id);

        if (!conversationParticipants.has(normalizedConversationId)) {
            conversationParticipants.set(
                normalizedConversationId,
                new Set([customerId, artisanId])
            );
        }

        if (!conversationSubscriptions.has(userId)) {
            conversationSubscriptions.set(userId, new Map());
        }

        const userSubscriptions = conversationSubscriptions.get(userId);

        if (!userSubscriptions.has(normalizedConversationId)) {
            userSubscriptions.set(normalizedConversationId, new Set());
        }

        userSubscriptions.get(normalizedConversationId).add(socket.id);
    }

    const otherParticipantId =
        userId === customerId ? artisanId : customerId;

    const otherParticipantSockets = connectedUsers.get(otherParticipantId);
    const isOnline = Boolean(
        otherParticipantSockets && otherParticipantSockets.size > 0
    );

    let lastSeen = null;

    if (!isOnline) {
        const otherParticipant = await User.findById(otherParticipantId)
            .select("lastSeen")
            .lean();

        lastSeen = otherParticipant?.lastSeen || null;
    }

    socket.emit("presence_snapshot", {
        conversationId: normalizedConversationId,
        userId: otherParticipantId,
        isOnline,
        lastSeen,
    });
};

const unsubscribeFromConversation = (socket, conversationId) => {
    if (!conversationId || !socket.data.presenceConversations) {
        return;
    }

    const normalizedConversationId = String(conversationId);

    if (!socket.data.presenceConversations.has(normalizedConversationId)) {
        return;
    }

    const userId = String(socket.user.userId);

    socket.leave(`conversation:${normalizedConversationId}`);
    socket.data.presenceConversations.delete(normalizedConversationId);

    // Remove this socket from the conversation's subscribers.
    const subscribers = conversationSubscribers.get(normalizedConversationId);

    if (subscribers) {
        subscribers.delete(socket.id);

        // No active listeners remain; discard the conversation tracking.
        if (subscribers.size === 0) {
            conversationSubscribers.delete(normalizedConversationId);
            conversationParticipants.delete(normalizedConversationId);
        }
    }

    // Remove this socket from the user's conversation subscriptions.
    const userSubscriptions = conversationSubscriptions.get(userId);

    if (userSubscriptions) {
        const socketIds = userSubscriptions.get(normalizedConversationId);

        if (socketIds) {
            socketIds.delete(socket.id);

            if (socketIds.size === 0) {
                userSubscriptions.delete(normalizedConversationId);
            }
        }

        if (userSubscriptions.size === 0) {
            conversationSubscriptions.delete(userId);
        }
    }
};

const handleDisconnect = async (io, socket) => {
    const userId = String(socket.user.userId);
    const userSockets = connectedUsers.get(userId);

    if (userSockets) {
        userSockets.delete(socket.id);

        if (userSockets.size === 0) {
            connectedUsers.delete(userId);

            const lastSeen = new Date();

            await User.updateOne(
                { _id: userId },
                { $set: { lastSeen } }
            );

            // A different tab may have reconnected while the database
            // update was running. Do not leave that user marked offline.
            if (connectedUsers.has(userId)) {
                await User.updateOne(
                    { _id: userId },
                    { $set: { lastSeen: null } }
                );
            } else {
                broadcastPresence(io, userId, false, lastSeen);
            }
        }
    }

    // Remove this socket's conversation subscriptions.
    const subscribedConversations = [
        ...(socket.data.presenceConversations || []),
    ];

    for (const conversationId of subscribedConversations) {
        unsubscribeFromConversation(socket, conversationId);
    }
};

module.exports = {
    registerSocket,
    subscribeToConversation,
    unsubscribeFromConversation,
    handleDisconnect,
};
