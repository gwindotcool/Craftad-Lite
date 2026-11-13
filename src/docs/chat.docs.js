
cat > src/docs/chat.docs.js <<'EOF'
/**
 * @swagger
 * tags:
 *   - name: Chat
 *     description: Private, application-based customer and artisan conversations
 *
 * components:
 *   schemas:
 *     ConversationJob:
 *       type: object
 *       properties:
 *         _id:
 *           type: string
 *         title:
 *           type: string
 *         category:
 *           type: string
 *         status:
 *           type: string
 *
 *     ConversationApplication:
 *       type: object
 *       properties:
 *         _id:
 *           type: string
 *         status:
 *           type: string
 *           enum: [pending, negotiating, price_agreed, accepted, rejected, withdrawn]
 *         proposedPrice:
 *           type: number
 *           nullable: true
 *         agreedPrice:
 *           type: number
 *           nullable: true
 *
 *     Conversation:
 *       type: object
 *       properties:
 *         _id:
 *           type: string
 *         application:
 *           oneOf:
 *             - type: string
 *             - $ref: '#/components/schemas/ConversationApplication'
 *         job:
 *           oneOf:
 *             - type: string
 *             - $ref: '#/components/schemas/ConversationJob'
 *         customer:
 *           type: string
 *           description: Customer user ID
 *         artisan:
 *           type: string
 *           description: Artisan user ID
 *         lastMessage:
 *           type: string
 *           description: Text preview of the latest message
 *         lastMessageAt:
 *           type: string
 *           format: date-time
 *         isClosed:
 *           type: boolean
 *           example: false
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updatedAt:
 *           type: string
 *           format: date-time
 *
 *     MessageSender:
 *       type: object
 *       properties:
 *         _id:
 *           type: string
 *         fullName:
 *           type: string
 *         role:
 *           type: string
 *           enum: [customer, artisan]
 *
 *     Message:
 *       type: object
 *       properties:
 *         _id:
 *           type: string
 *         conversation:
 *           type: string
 *         job:
 *           type: string
 *         sender:
 *           oneOf:
 *             - type: string
 *             - $ref: '#/components/schemas/MessageSender'
 *         recipient:
 *           type: string
 *         type:
 *           type: string
 *           enum: [text, price_offer]
 *         text:
 *           type: string
 *           example: I have reviewed the job details. Can we discuss the price?
 *         priceOffer:
 *           type: string
 *           nullable: true
 *           description: Associated price offer ID for structured negotiation messages
 *         isRead:
 *           type: boolean
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updatedAt:
 *           type: string
 *           format: date-time
 *
 *     CreateConversationRequest:
 *       type: object
 *       required: [applicationId]
 *       properties:
 *         applicationId:
 *           type: string
 *           example: 68f123456789abcdef123456
 *
 *     SendMessageRequest:
 *       type: object
 *       required: [text]
 *       properties:
 *         text:
 *           type: string
 *           minLength: 1
 *           maxLength: 5000
 *           example: I have reviewed the job details. Can we discuss the price?
 *
 *     ChatError:
 *       type: object
 *       properties:
 *         success:
 *           type: boolean
 *           example: false
 *         message:
 *           type: string
 *
 * /api/chat/conversations:
 *   get:
 *     summary: Get the logged-in user's conversations
 *     description: Returns conversations where the authenticated user is either the customer or the artisan. Job and application information are populated.
 *     tags: [Chat]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Conversations retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 count:
 *                   type: integer
 *                 conversations:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Conversation'
 *       401:
 *         description: Authentication required or token invalid
 *       500:
 *         description: Failed to retrieve conversations
 *
 *   post:
 *     summary: Get or create an application conversation
 *     description: Retrieves the existing conversation for an application or creates one if it does not exist. Only the customer who owns the job and the artisan who submitted the application can access it. Rejected and withdrawn applications cannot be used.
 *     tags: [Chat]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/CreateConversationRequest'
 *     responses:
 *       200:
 *         description: Existing conversation retrieved or new conversation created
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: Conversation retrieved successfully.
 *                 conversation:
 *                   $ref: '#/components/schemas/Conversation'
 *       400:
 *         description: Application ID missing, invalid, or application is rejected or withdrawn
 *       401:
 *         description: Authentication required or token invalid
 *       403:
 *         description: User is not a participant in the application
 *       404:
 *         description: Application or associated job not found
 *       500:
 *         description: Failed to retrieve or create conversation
 *
 * /api/chat/conversations/{conversationId}/messages:
 *   get:
 *     summary: Get messages in a conversation
 *     description: Retrieves paginated messages in chronological order. Only the customer and artisan participants can access the messages. Sender information is populated.
 *     tags: [Chat]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: conversationId
 *         required: true
 *         description: MongoDB ID of the conversation
 *         schema:
 *           type: string
 *           example: 68f123456789abcdef123456
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           minimum: 1
 *           default: 1
 *       - in: query
 *         name: limit
 *         description: Number of messages per page. Values are capped at 100.
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 100
 *           default: 20
 *     responses:
 *       200:
 *         description: Messages retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 page:
 *                   type: integer
 *                 limit:
 *                   type: integer
 *                 totalMessages:
 *                   type: integer
 *                 totalPages:
 *                   type: integer
 *                 messages:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Message'
 *       400:
 *         description: Invalid conversation ID
 *       401:
 *         description: Authentication required or token invalid
 *       403:
 *         description: User is not a participant in the conversation
 *       404:
 *         description: Conversation not found
 *       500:
 *         description: Failed to retrieve messages
 *
 *   post:
 *     summary: Send a text message in a conversation
 *     description: Sends a text message to the other participant. Messages cannot be sent in a closed conversation. Message text must contain non-whitespace characters and cannot exceed 5000 characters.
 *     tags: [Chat]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: conversationId
 *         required: true
 *         description: MongoDB ID of the conversation
 *         schema:
 *           type: string
 *           example: 68f123456789abcdef123456
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/SendMessageRequest'
 *     responses:
 *       201:
 *         description: Message sent successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: Message sent successfully.
 *                 data:
 *                   $ref: '#/components/schemas/Message'
 *       400:
 *         description: Invalid conversation ID, empty message, message exceeds 5000 characters, or conversation is closed
 *       401:
 *         description: Authentication required or token invalid
 *       403:
 *         description: User is not a participant in the conversation
 *       404:
 *         description: Conversation not found
 *       500:
 *         description: Failed to send message
 */
EOF
