const mongoose = require("mongoose");
const Message = require("../models/Message");
const Conversation = require("../models/Conversation");
const Application = require("../models/Application");
const {uploadChatAttachments, deleteChatMedia, generateChatMediaUrl} = require("../services/chatMediaService");

// Get all conversations belonging to the logged-in user
exports.getUserConversations = async (req, res) => {
    try {
        const userId = req.user.id;

        const conversations = await Conversation.find({
            $or: [
                { customer: userId },
                { artisan: userId }
            ]
        })
            .populate("job", "title category status location")
            .populate("application", "status proposedPrice agreedPrice currentOffer")
            .populate("customer", "fullName role")
            .populate("artisan", "fullName role")
            .sort({ lastMessageAt: -1 })
            .lean();

        return res.status(200).json({
            success: true,
            count: conversations.length,
            conversations
        });

    } catch (error) {
        console.error("Get conversations error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to retrieve conversations."
        });
    }
};

// Get the total number of unread messages for the logged-in user
exports.getUnreadCount = async (req, res) => {
    try {
        const userId = req.user.id;

        const unreadCount = await Message.countDocuments({
            recipient: userId,
            isRead: false
        });

        return res.status(200).json({
            success: true,
            unreadCount
        });
    } catch (error) {
        console.error("Get unread message count error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to retrieve unread message count."
        });
    }
};


// Get an existing conversation or create one for an application
exports.getOrCreateConversation = async (req, res) => {
    try {
        const { applicationId } = req.body;
        const userId = req.user.id;

        if (!applicationId) {
            return res.status(400).json({
                success: false,
                message: "Application ID is required."
            });
        }
        if (!mongoose.Types.ObjectId.isValid(applicationId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid application ID."
            });
        }


        const application = await Application.findById(applicationId)
            .populate("job", "customer title status location")

        if (!application || !application.job) {
            return res.status(404).json({
                success: false,
                message: "Application not found."
            });
        }

        const customerId = application.job.customer.toString();
        const artisanId = application.artisan.toString();

        const isCustomer = customerId === userId.toString();
        const isArtisan = artisanId === userId.toString();

        if (!isCustomer && !isArtisan) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to access this conversation."
            });
        }

        if (["rejected", "withdrawn"].includes(application.status)) {
            return res.status(400).json({
                success: false,
                message: "This application is no longer active."
            });
        }

        // Reuse the conversation created when the application was submitted.
        // $setOnInsert prevents overwriting an existing conversation.
        let conversation;

        try {
            conversation = await Conversation.findOneAndUpdate(
                { application: application._id },
                {
                    $setOnInsert: {
                        application: application._id,
                        job: application.job._id,
                        customer: application.job.customer,
                        artisan: application.artisan
                    }
                },
                {
                    new: true,
                    upsert: true,
                    setDefaultsOnInsert: true
                }
            );
        } catch (error) {
            // Handle a possible duplicate-key race using the unique application index.
            if (error.code !== 11000) {
                throw error;
            }

            conversation = await Conversation.findOne({
                application: application._id
            });
        }

        await conversation.populate([
            { path: "job", select: "title category status location" },
            {
                path: "application",
                select: "status proposedPrice agreedPrice currentOffer artisan",
                populate: {
                    path: "artisan",
                    select: "fullName role"
                }
            },
            { path: "customer", select: "fullName role" },
            { path: "artisan", select: "fullName role" }
        ]);

        return res.status(200).json({
            success: true,
            message: "Conversation retrieved successfully.",
            conversation
        });

    } catch (error) {
        console.error("Get or create conversation error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to retrieve conversation."
        });
    }
};


// Get messages belonging to one conversation
exports.getConversationMessages = async (req, res) => {
    try {
        const { conversationId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(conversationId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid conversation ID."
            });
        }
        const userId = req.user.id;

        const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
        const limit = Math.min(
            Math.max(parseInt(req.query.limit, 10) || 20, 1),
            100
        );

        const skip = (page - 1) * limit;

        const conversation = await Conversation.findById(conversationId)
            .select("customer artisan");

        if (!conversation) {
            return res.status(404).json({
                success: false,
                message: "Conversation not found."
            });
        }

        const isParticipant =
            conversation.customer.toString() === userId.toString() ||
            conversation.artisan.toString() === userId.toString();


        if (!isParticipant) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to view these messages."
            });
        }

// Mark only incoming messages as read.
// Messages sent by the logged-in user are not affected.

        // Find only incoming unread messages in this conversation.
        const unreadMessages = await Message.find({
            conversation: conversationId,
            recipient: userId,
            isRead: false
        })
            .select("_id sender")
            .lean();

        if (unreadMessages.length > 0) {
            // Atomically mark each message as read.
            // Only messages this request actually changes are included in receipts.
            const updatedMessages = await Promise.all(
                unreadMessages.map((message) =>
                    Message.findOneAndUpdate(
                        {
                            _id: message._id,
                            conversation: conversationId,
                            recipient: userId,
                            isRead: false
                        },
                        {
                            $set: { isRead: true }
                        },
                        {
                            new: true
                        }
                    )
                        .select("_id sender")
                        .lean()
                )
            );

            const messagesActuallyMarkedRead = updatedMessages.filter(Boolean);

            if (messagesActuallyMarkedRead.length > 0) {
                const io = req.app.get("io");

                if (io) {
                    const messagesBySender = new Map();

                    for (const message of messagesActuallyMarkedRead) {
                        const senderId = message.sender.toString();

                        if (!messagesBySender.has(senderId)) {
                            messagesBySender.set(senderId, []);
                        }

                        messagesBySender.get(senderId).push(
                            message._id.toString()
                        );
                    }

                    const readAt = new Date();

                    for (const [senderId, senderMessageIds] of messagesBySender) {
                        io.to(`user:${senderId}`).emit("messages_read", {
                            conversationId: conversationId.toString(),
                            messageIds: senderMessageIds,
                            readBy: userId.toString(),
                            readAt
                        });
                    }
                }
            }
        }
        const filter = { conversation: conversationId };


        const [messages, totalMessages] = await Promise.all([
            Message.find(filter)
                .populate("sender", "fullName role")
                .populate("priceOffer", "amount status proposedBy")
                .sort({ createdAt: 1 })
                .skip(skip)
                .limit(limit)
                .lean(),

            Message.countDocuments(filter)
        ]);
        // Generate temporary delivery URLs for media messages.
// This happens only after conversation membership is verified.
        const messagesWithMediaUrls = await Promise.all(
            messages.map(async (message) => {
                if (
                    message.type !== "media" ||
                    !message.media ||
                    message.media.length === 0
                ) {
                    return message;
                }

                const mediaWithUrls = message.media.map((file) => ({
                    ...file,
                    url: generateChatMediaUrl(file)
                }));

                return {
                    ...message,
                    media: mediaWithUrls
                };
            })
        );

        return res.status(200).json({
            success: true,
            page,
            limit,
            totalMessages,
            totalPages: Math.ceil(totalMessages / limit),
            messages: messagesWithMediaUrls,
        });

    } catch (error) {
        console.error("Get conversation messages error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to retrieve messages."
        });
    }
};

exports.sendMessage = async (req, res) => {
    const session = await mongoose.startSession();

    try {
        const { conversationId } = req.params;
        const { text } = req.body;
        const userId = req.user.id;

        // Validate conversation ID
        if (!mongoose.Types.ObjectId.isValid(conversationId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid conversation ID."
            });
        }

        // Validate message text
        if (typeof text !== "string" || !text.trim()) {
            return res.status(400).json({
                success: false,
                message: "Message text is required."
            });
        }

        if (text.trim().length > 5000) {
            return res.status(400).json({
                success: false,
                message: "Message cannot exceed 5000 characters."
            });
        }

        let message;

        await session.withTransaction(async () => {
            const conversation = await Conversation.findById(conversationId)
                .session(session);

            if (!conversation) {
                const error = new Error("Conversation not found.");
                error.statusCode = 404;
                throw error;
            }

            const isCustomer =
                conversation.customer.toString() === userId.toString();

            const isArtisan =
                conversation.artisan.toString() === userId.toString();

            if (!isCustomer && !isArtisan) {
                const error = new Error(
                    "You are not authorized to send messages in this conversation."
                );
                error.statusCode = 403;
                throw error;
            }

            if (conversation.isClosed) {
                const error = new Error("This conversation is closed.");
                error.statusCode = 400;
                throw error;
            }

            const recipientId = isCustomer
                ? conversation.artisan
                : conversation.customer;

            const [createdMessage] = await Message.create(
                [{
                    conversation: conversation._id,
                    job: conversation.job,
                    sender: userId,
                    recipient: recipientId,
                    type: "text",
                    text: text.trim()
                }],
                { session }
            );

            conversation.lastMessage = text.trim();
            conversation.lastMessageAt = createdMessage.createdAt;

            await conversation.save({ session });

            message = createdMessage;
        });

        return res.status(201).json({
            success: true,
            message: "Message sent successfully.",
            data: message
        });

    } catch (error) {
        console.error("Send message error:", error);

        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.statusCode
                ? error.message
                : "Failed to send message."
        });

    } finally {
        await session.endSession();
    }
};
exports.authorizeMediaUpload = async (req, res, next) => {
    try {
        const { conversationId } = req.params;
        const userId = req.user.id;

        if (!mongoose.Types.ObjectId.isValid(conversationId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid conversation ID."
            });
        }

        const conversation = await Conversation.findById(conversationId)
            .select("customer artisan isClosed");

        if (!conversation) {
            return res.status(404).json({
                success: false,
                message: "Conversation not found."
            });
        }

        const isParticipant =
            conversation.customer.toString() === userId.toString() ||
            conversation.artisan.toString() === userId.toString();

        if (!isParticipant) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to upload media to this conversation."
            });
        }

        if (conversation.isClosed) {
            return res.status(400).json({
                success: false,
                message: "This conversation is closed."
            });
        }

        next();
    } catch (error) {
        console.error("Authorize chat media upload error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to authorize media upload."
        });
    }
};

exports.sendMediaMessage = async (req, res) => {
    const { conversationId } = req.params;
    const userId = req.user.id;

    let uploadedMedia = [];
    let databaseCommitted = false;

    try {
        if (!mongoose.Types.ObjectId.isValid(conversationId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid conversation ID."
            });
        }

        const text =
            typeof req.body.text === "string"
                ? req.body.text.trim()
                : "";

        if (text.length > 5000) {
            return res.status(400).json({
                success: false,
                message: "Caption cannot exceed 5000 characters."
            });
        }

        if (!req.files || req.files.length === 0) {
            return res.status(400).json({
                success: false,
                message: "At least one image or video is required."
            });
        }

        // Authorize before uploading anything to Cloudinary.
        const conversation = await Conversation.findById(conversationId);

        if (!conversation) {
            return res.status(404).json({
                success: false,
                message: "Conversation not found."
            });
        }

        const isCustomer =
            conversation.customer.toString() === userId.toString();

        const isArtisan =
            conversation.artisan.toString() === userId.toString();

        if (!isCustomer && !isArtisan) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to send messages in this conversation."
            });
        }

        if (conversation.isClosed) {
            return res.status(400).json({
                success: false,
                message: "This conversation is closed."
            });
        }

        const recipientId = isCustomer
            ? conversation.artisan
            : conversation.customer;

        // Upload only after authorization succeeds.
        uploadedMedia = await uploadChatAttachments(req.files);

// Generate delivery URLs before saving the database message.
// If URL generation fails, the catch block can clean up Cloudinary.
        const responseMedia = uploadedMedia.map((file) => ({
            ...file,
            url: generateChatMediaUrl(file)
        }));

        const session = await mongoose.startSession();

        let message;

        try {
            await session.withTransaction(async () => {
                const currentConversation =
                    await Conversation.findOne({
                        _id: conversationId,
                        isClosed: false,
                        $or: [
                            { customer: userId },
                            { artisan: userId }
                        ]
                    }).session(session);

                if (!currentConversation) {
                    const error = new Error(
                        "Conversation is no longer available."
                    );
                    error.statusCode = 409;
                    throw error;
                }

                const [createdMessage] = await Message.create(
                    [{
                        conversation: currentConversation._id,
                        job: currentConversation.job,
                        sender: userId,
                        recipient: currentConversation.customer.toString() === userId.toString()
                            ? currentConversation.artisan
                            : currentConversation.customer,
                        type: "media",
                        text,
                        media: uploadedMedia
                    }],
                    { session }
                );

                currentConversation.lastMessage =
                    text || `Sent ${uploadedMedia.length} attachment(s)`;

                currentConversation.lastMessageAt =
                    createdMessage.createdAt;

                await currentConversation.save({ session });

                message = createdMessage;
            });
            databaseCommitted = true;
        } finally {
            await session.endSession();
        }

        return res.status(201).json({
            success: true,
            message: "Media message sent successfully.",
            data: {
                ...message.toObject(),
                media: responseMedia
            }
        });

    } catch (error) {
        console.error("Send media message error:", error);

        // Cloudinary uploads cannot be rolled back by MongoDB.
        // Delete them if the message was not successfully saved.
        if (uploadedMedia.length && !databaseCommitted) {
            try {
                await deleteChatMedia(uploadedMedia);
            } catch (cleanupError) {
                console.error(
                    "Chat media cleanup failed:",
                    cleanupError
                );
            }
        }

        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.statusCode
                ? error.message
                : "Failed to send media message."
        });
    }
};
