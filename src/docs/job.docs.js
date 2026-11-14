
/**
 * @swagger
 * tags:
 *   - name: Jobs
 *     description: Job creation, management, and completion
 *   - name: Applications
 *     description: Artisan applications, price negotiation, and job assignment
 *
 * components:
 *   schemas:
 *
 *     JobMedia:
 *       type: object
 *       properties:
 *         url:
 *           type: string
 *           description: URL of the uploaded media file
 *         key:
 *           type: string
 *           description: External storage key
 *         mimeType:
 *           type: string
 *           example: image/jpeg
 *         size:
 *           type: number
 *           minimum: 1
 *           description: File size
 *         originalName:
 *           type: string
 *         uploadedAt:
 *           type: string
 *           format: date-time
 *
 *     Job:
 *       type: object
 *       properties:
 *         _id:
 *           type: string
 *         customer:
 *           type: string
 *           description: ID of the customer who created the job
 *         title:
 *           type: string
 *           example: Fix leaking kitchen pipe
 *         description:
 *           type: string
 *           example: The main pipe under the kitchen sink is leaking.
 *         category:
 *           type: string
 *           enum: [electrician, plumber, carpenter, mechanic, welder, painter, cleaner]
 *         budget:
 *           type: number
 *           nullable: true
 *           minimum: 5000
 *           description: Optional customer budget guidance in NGN. If provided, it must be at least 5000.
 *           example: 25000
 *         agreedPrice:
 *           type: number
 *           nullable: true
 *           minimum: 5000
 *           description: Final price recorded after an offer is accepted
 *           example: 22000
 *         media:
 *           type: array
 *           description: Uploaded media metadata stored with the job
 *           items:
 *             $ref: '#/components/schemas/JobMedia'
 *         location:
 *           type: string
 *           example: Ibadan
 *         status:
 *           type: string
 *           enum: [open, assigned, in_progress, completed, customer_confirmed, paid]
 *           example: open
 *         assignedArtisan:
 *           type: string
 *           nullable: true
 *           description: ID of the assigned ArtisanProfile
 *         applicationRevision:
 *           type: integer
 *           minimum: 0
 *           description: Revision counter incremented when an artisan applies
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updatedAt:
 *           type: string
 *           format: date-time
 *
 *     Application:
 *       type: object
 *       properties:
 *         _id:
 *           type: string
 *         artisan:
 *           type: string
 *           description: User ID of the artisan who applied
 *         job:
 *           type: string
 *         message:
 *           type: string
 *           example: I have five years of experience and can handle this job.
 *         proposedPrice:
 *           type: number
 *           nullable: true
 *           minimum: 5000
 *           description: Artisan's original offer. Null until the first price offer is submitted.
 *           example: 22000
 *         agreedPrice:
 *           type: number
 *           nullable: true
 *           minimum: 5000
 *           description: Final agreed price after the customer accepts an offer
 *         currentOffer:
 *           type: string
 *           nullable: true
 *           description: ID of the latest pending price offer
 *         status:
 *           type: string
 *           enum: [pending, negotiating, price_agreed, accepted, rejected, withdrawn]
 *           example: negotiating
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updatedAt:
 *           type: string
 *           format: date-time
 *
 *     PriceOffer:
 *       type: object
 *       properties:
 *         _id:
 *           type: string
 *         application:
 *           type: string
 *         conversation:
 *           type: string
 *         proposedBy:
 *           type: string
 *           description: User ID of the customer or artisan who submitted the offer
 *         amount:
 *           type: number
 *           minimum: 5000
 *           example: 22000
 *         status:
 *           type: string
 *           enum: [pending, accepted, rejected, superseded, withdrawn]
 *         respondedBy:
 *           type: string
 *           nullable: true
 *         respondedAt:
 *           type: string
 *           format: date-time
 *           nullable: true
 *         supersedes:
 *           type: string
 *           nullable: true
 *           description: Previous offer replaced by this counteroffer
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updatedAt:
 *           type: string
 *           format: date-time
 *
 *     CreateJobRequest:
 *       type: object
 *       required: [title, description, category, location]
 *       properties:
 *         title:
 *           type: string
 *           example: Fix leaking kitchen pipe
 *         description:
 *           type: string
 *           example: The main pipe under the kitchen sink is leaking.
 *         category:
 *           type: string
 *           enum: [electrician, plumber, carpenter, mechanic, welder, painter, cleaner]
 *         budget:
 *           type: number
 *           minimum: 5000
 *           nullable: true
 *           description: Optional customer budget guidance in NGN. If provided, it must be at least 5000.
 *           example: 25000
 *         location:
 *           type: string
 *           example: Ibadan
 *         media:
 *           type: array
 *           maxItems: 5
 *           description: Optional job photos or videos. Maximum 5 files, 50 MB per file.
 *           items:
 *             type: string
 *             format: binary
 *
 *     ApplyForJobRequest:
 *       type: object
 *       required: [message]
 *       properties:
 *         message:
 *           type: string
 *           example: I have five years of experience and can handle this job.
 *
 *     SubmitPriceOfferRequest:
 *       type: object
 *       required: [amount]
 *       properties:
 *         amount:
 *           type: number
 *           minimum: 5000
 *           description: Offer amount in NGN. Must be a JSON number, not a string.
 *           example: 22000
 *
 *     JobResponse:
 *       type: object
 *       properties:
 *         success:
 *           type: boolean
 *           example: true
 *         message:
 *           type: string
 *         job:
 *           $ref: '#/components/schemas/Job'
 *
 *     ApplicationResponse:
 *       type: object
 *       properties:
 *         success:
 *           type: boolean
 *           example: true
 *         message:
 *           type: string
 *         application:
 *           $ref: '#/components/schemas/Application'
 *
 *     PriceOfferResponse:
 *       type: object
 *       properties:
 *         success:
 *           type: boolean
 *           example: true
 *         message:
 *           type: string
 *         data:
 *           $ref: '#/components/schemas/PriceOffer'
 *
 *     ApiError:
 *       type: object
 *       properties:
 *         success:
 *           type: boolean
 *           example: false
 *         message:
 *           type: string
 *
 * /api/job/create-job:
 *   post:
 *     summary: Create a new job
 *     description: Creates a job for the authenticated customer. Budget and media uploads are optional. Upload media using the media field.
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             $ref: '#/components/schemas/CreateJobRequest'
 *           encoding:
 *             media:
 *               style: form
 *               explode: true
 *     responses:
 *       201:
 *         description: Job created successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/JobResponse'
 *       400:
 *         description: Required fields missing, invalid category or budget, unsupported media type, or upload limit exceeded
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Customer role required
 *       500:
 *         description: Job creation or media upload failed
 *
 * /api/job/my-jobs:
 *   get:
 *     summary: Get the authenticated user's jobs
 *     description: Customers see jobs they created. Artisans see jobs assigned to their artisan profile.
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 10
 *     responses:
 *       200:
 *         description: Jobs retrieved successfully
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Unsupported user role
 *       404:
 *         description: Artisan profile not found
 *       500:
 *         description: Failed to retrieve jobs
 *
 * /api/job/open-jobs:
 *   get:
 *     summary: Get open jobs available to artisans
 *     description: Returns jobs whose status is open, with pagination.
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 10
 *     responses:
 *       200:
 *         description: Available jobs retrieved successfully
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Artisan role required
 *       500:
 *         description: Failed to retrieve available jobs
 *
 * /api/job/{jobId}/start:
 *   patch:
 *     summary: Artisan starts an assigned job
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: jobId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Job started successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/JobResponse'
 *       400:
 *         description: Job has no assigned artisan or is not in an assigned state
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Artisan is not assigned to this job
 *       404:
 *         description: Job or artisan profile not found
 *       500:
 *         description: Failed to start job
 *
 * /api/job/{jobId}/complete:
 *   patch:
 *     summary: Artisan marks a job as completed
 *     description: Marks an in-progress job as completed and notifies the customer to confirm it.
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: jobId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Job marked as complete and awaiting customer confirmation
 *       400:
 *         description: Job is not in progress
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Only the assigned artisan can complete the job
 *       404:
 *         description: Job not found
 *       500:
 *         description: Failed to complete job
 *
 * /api/job/{jobId}/confirm:
 *   patch:
 *     summary: Customer confirms job completion
 *     description: Confirms a completed job, releases held escrow funds, credits the artisan wallet, and records the platform fee.
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: jobId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Job confirmed and funds released
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 message:
 *                   type: string
 *                 data:
 *                   type: object
 *                   properties:
 *                     totalEscrowReleased:
 *                       type: number
 *                     artisanReceived:
 *                       type: number
 *                     platformFee:
 *                       type: number
 *       400:
 *         description: Confirmation failed, including invalid ownership, job status, or escrow state
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Customer role required
 *
 * /api/job/{jobId}/reject:
 *   patch:
 *     summary: Artisan rejects an assigned job
 *     description: Reopens the job, withdraws the accepted application, refunds the customer wallet, and marks the held escrow as refunded.
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: jobId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Job rejected and customer refunded
 *       400:
 *         description: Job cannot be rejected in its current state or is not assigned to this artisan
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Artisan role required
 *       500:
 *         description: Rejection or refund processing failed
 *
 * /api/applications/apply/{jobId}:
 *   post:
 *     summary: Artisan applies for a job
 *     description: Creates an application with a private conversation. The initial proposedPrice is null; the artisan submits the first price through the offers endpoint.
 *     tags: [Applications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: jobId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ApplyForJobRequest'
 *     responses:
 *       201:
 *         description: Application and private conversation created
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApplicationResponse'
 *       400:
 *         description: Application message missing or artisan attempting to apply to their own job
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Artisan role required
 *       404:
 *         description: Job not found
 *       409:
 *         description: Job unavailable or artisan has already applied
 *       500:
 *         description: Application creation failed
 *
 * /api/applications/job/{jobId}:
 *   get:
 *     summary: Get applications for a job
 *     description: Only the customer who owns the job can retrieve its applications.
 *     tags: [Applications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: jobId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Applications retrieved successfully
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Customer does not own the job
 *       404:
 *         description: Job not found
 *       500:
 *         description: Failed to retrieve applications
 *
 * /api/applications/accept/{applicationId}:
 *   patch:
 *     summary: Customer accepts an application
 *     description: Accepts the artisan's current pending offer, assigns the job, deducts the agreed amount from the customer wallet, and secures the funds in escrow. Competing applications are rejected.
 *     tags: [Applications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: applicationId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Application accepted and funds secured in escrow
 *       400:
 *         description: Invalid offer amount, job unavailable or unauthorized, or insufficient wallet funds
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Customer role required
 *       404:
 *         description: Application not found or not available for acceptance
 *       409:
 *         description: No active offer or escrow conflict
 *       503:
 *         description: Transaction outcome uncertain or transaction retry limit reached
 *       500:
 *         description: Unexpected assignment or escrow error
 *
 * /api/applications/{applicationId}/payment-status:
 *   get:
 *     summary: Check application payment status
 *     description: Allows the customer who owns the job to check whether the application acceptance payment is confirmed in escrow.
 *     tags: [Applications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: applicationId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Payment status retrieved
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 paymentStatus:
 *                   type: string
 *                   enum: [confirmed, unknown]
 *                 message:
 *                   type: string
 *                 data:
 *                   type: object
 *                   nullable: true
 *                   properties:
 *                     applicationId:
 *                       type: string
 *                     jobId:
 *                       type: string
 *                     escrowReference:
 *                       type: string
 *                     amount:
 *                       type: number
 *       400:
 *         description: Invalid application ID
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Customer does not own the job
 *       404:
 *         description: Application not found
 *       500:
 *         description: Unable to retrieve payment status
 *
 * /api/applications/{applicationId}/reject:
 *   patch:
 *     summary: Customer rejects an application
 *     description: Only applications with pending status can be rejected. Applications already in negotiation cannot be rejected through this endpoint.
 *     tags: [Applications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: applicationId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Application successfully rejected
 *       400:
 *         description: Application is not pending
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Customer does not own the application
 *       404:
 *         description: Application not found
 *       500:
 *         description: Failed to reject application
 *
 * /api/applications/{applicationId}/offers:
 *   post:
 *     summary: Submit a price offer or counteroffer
 *     description: The artisan must submit the initial offer. After that, the customer and artisan can alternate offers. Only one pending offer is allowed per application, and the other participant must respond before another offer can be submitted.
 *     tags: [Applications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: applicationId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/SubmitPriceOfferRequest'
 *     responses:
 *       201:
 *         description: Price offer submitted successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/PriceOfferResponse'
 *       400:
 *         description: Invalid ID, invalid offer amount, or initial offer submitted by customer
 *       401:
 *         description: Authentication required
 *       403:
 *         description: User is not a participant in the application
 *       404:
 *         description: Application, job, or active conversation not found
 *       409:
 *         description: Job is no longer open, application unavailable, or previous offer has not been answered
 *       500:
 *         description: Failed to submit price offer
 *
 *   get:
 *     summary: Get price offers for an application
 *     description: Returns the negotiation history to the customer who owns the job or the artisan who submitted the application.
 *     tags: [Applications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: applicationId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Price offers retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 count:
 *                   type: integer
 *                 data:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/PriceOffer'
 *       400:
 *         description: Invalid application ID
 *       401:
 *         description: Authentication required
 *       403:
 *         description: User is not a participant in the application
 *       404:
 *         description: Application not found
 *       500:
 *         description: Failed to retrieve price offers
 */
