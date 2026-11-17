
/**
 * @swagger
 * tags:
 *   - name: Chat
 *     description: Private, application-based conversations between customers and artisans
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
 *           description: Preview of the latest message
 *         lastMessageAt:
 *           type: string
 *           format: date-time
 *           nullable: true
 *         isClosed:
 *           type: boolean
 *           description: Indicates whether messaging is disabled for this conversation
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
 *     ChatMedia:
 *       type: object
 *       description: Media attachment metadata returned with a conversation message
 *       properties:
 *         publicId:
 *           type: string
 *           description: Cloudinary asset identifier
 *         resourceType:
 *           type: string
 *           enum: [image, video]
 *         format:
 *           type: string
 *           example: jpg
 *         mimeType:
 *           type: string
 *           example: image/jpeg
 *         size:
 *           type: number
 *           description: Original file size in bytes
 *         originalName:
 *           type: string
 *           example: damaged-electrical-panel.jpg
 *         url:
 *           type: string
 *           format: uri
 *           description: Temporary media delivery URL generated for conversation participants. The URL expires after approximately five minutes.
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
 *           enum: [text, price_offer, media]
 *         text:
 *           type: string
 *           description: Text content or optional caption accompanying a media message
 *           example: I have reviewed the job details. Can we discuss the price?
 *         priceOffer:
 *           type: string
 *           nullable: true
 *           description: Associated price offer ID for structured negotiation messages
 *         media:
 *           type: array
 *           description: Image and video attachments associated with a media message
 *           items:
 *             $ref: '#/components/schemas/ChatMedia'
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
 *       required:
 *         - applicationId
 *       properties:
 *         applicationId:
 *           type: string
 *           example: 68f123456789abcdef123456
 *           description: ID of the artisan's application associated with the job
 *
 *     SendMessageRequest:
 *       type: object
 *       required:
 *         - text
 *       properties:
 *         text:
 *           type: string
 *           minLength: 1
 *           maxLength: 5000
 *           example: I have reviewed the job details. Can we discuss the price?
 *
 *     SendMediaMessageRequest:
 *       type: object
 *       required:
 *         - media
 *       properties:
 *         media:
 *           type: array
 *           minItems: 1
 *           maxItems: 5
 *           description: |
 *             Media files to upload. At least one file is required.
 *             Accepted formats: JPEG, PNG, WebP, MP4, MOV and WebM.
 *             Maximum file size: 50 MB per file.
 *           items:
 *             type: string
 *             format: binary
 *         text:
 *           type: string
 *           maxLength: 5000
 *           description: Optional caption accompanying the uploaded media
 *           example: Here are the pictures showing the damaged wiring.
 *
 *     ChatError:
 *       type: object
 *       properties:
 *         success:
 *           type: boolean
 *           example: false
 *         message:
 *           type: string
 *           example: Failed to process chat request.
 *
 * /api/chat/conversations:
 *   get:
 *     summary: Get the logged-in user's conversations
 *     description: |
 *       Returns conversations where the authenticated user is either the customer
 *       or the artisan. Job and application information are populated.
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
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ChatError'
 *
 *   post:
 *     summary: Get or create an application conversation
 *     description: |
 *       Retrieves the existing conversation for an application or creates one
 *       if it does not exist. Only the customer who owns the job and the artisan
 *       who submitted the application can access it. Rejected and withdrawn
 *       applications cannot be used to create a conversation.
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
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ChatError'
 *
 * /api/chat/conversations/{conversationId}/messages:
 *   get:
 *     summary: Get messages in a conversation
 *     description: |
 *       Retrieves paginated messages in chronological order.
 *       Only the customer and artisan participating in the conversation
 *       can access its messages. Sender information is populated.
 *
 *       Media messages include attachment metadata and temporary delivery URLs.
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
 *                   example: true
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
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ChatError'
 *
 *   post:
 *     summary: Send a text message in a conversation
 *     description: |
 *       Sends a text message to the other conversation participant.
 *       Messages cannot be sent in a closed conversation.
 *       Message text must contain non-whitespace characters and cannot
 *       exceed 5,000 characters.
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
 *         description: Invalid conversation ID, empty message, message exceeds 5,000 characters, or conversation is closed
 *       401:
 *         description: Authentication required or token invalid
 *       403:
 *         description: User is not a participant in the conversation
 *       404:
 *         description: Conversation not found
 *       500:
 *         description: Failed to send message
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ChatError'
 *
 * /api/chat/conversations/{conversationId}/media:
 *   post:
 *     summary: Send image or video attachments in a conversation
 *     description: |
 *       Uploads one or more images or videos and sends them as a media message
 *       to the other conversation participant.
 *
 *       The request must use multipart/form-data. Attachments are uploaded
 *       to Cloudinary and stored as authenticated media assets. The response
 *       includes temporary delivery URLs for the uploaded files.
 *
 *       Only conversation participants can upload media. Uploading is disabled
 *       when the conversation is closed.
 *
 *       Upload restrictions:
 *       - Between 1 and 5 files per request.
 *       - Maximum 50 MB per file.
 *       - Accepted image formats: JPEG, PNG and WebP.
 *       - Accepted video formats: MP4, MOV and WebM.
 *       - Optional caption: maximum 5,000 characters.
 *
 *       File content signatures are checked in addition to the declared MIME type.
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
 *         multipart/form-data:
 *           schema:
 *             $ref: '#/components/schemas/SendMediaMessageRequest'
 *           encoding:
 *             media:
 *               contentType: image/jpeg, image/png, image/webp, video/mp4, video/quicktime, video/webm
 *     responses:
 *       201:
 *         description: Media message sent successfully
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
 *                   example: Media message sent successfully.
 *                 data:
 *                   allOf:
 *                     - $ref: '#/components/schemas/Message'
 *                     - type: object
 *                       properties:
 *                         type:
 *                           type: string
 *                           example: media
 *                         media:
 *                           type: array
 *                           items:
 *                             $ref: '#/components/schemas/ChatMedia'
 *       400:
 *         description: |
 *           Invalid conversation ID, conversation is closed, no media files
 *           provided, caption exceeds 5,000 characters, unsupported file type,
 *           invalid file signature, too many files, or file exceeds 50 MB.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ChatError'
 *       401:
 *         description: Authentication required or token invalid
 *       403:
 *         description: User is not a participant in the conversation
 *       404:
 *         description: Conversation not found
 *       409:
 *         description: Conversation became unavailable while the media upload was being processed
 *       500:
 *         description: Failed to upload or send media message
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ChatError'
 */
