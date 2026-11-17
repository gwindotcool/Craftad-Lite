
const express = require("express");
const router = express.Router();

const { protect } = require("../middleware/authMiddleware");
const chatController = require("../controllers/chatController");
const uploadChatMedia = require("../middleware/chatUpload");

router.use(protect);

// Get unread message count for the logged-in user
router.get("/unread-count", chatController.getUnreadCount);

// Get all conversations belonging to the logged-in user
router.get("/conversations", chatController.getUserConversations);

// Get or create a conversation for an application
router.post("/conversations", chatController.getOrCreateConversation);

// Get messages in a specific conversation
router.get("/conversations/:conversationId/messages", chatController.getConversationMessages);

// Send a message in a specific conversation
router.post("/conversations/:conversationId/messages", chatController.sendMessage);
// Upload images/videos to a private conversation
router.post("/conversations/:conversationId/media", chatController.authorizeMediaUpload, uploadChatMedia, chatController.sendMediaMessage);




module.exports = router;
