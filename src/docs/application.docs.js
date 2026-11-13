
/**
 * @swagger
 * tags:
 *   - name: Applications
 *     description: Job applications and price negotiation
 *
 * components:
 *   schemas:
 *     Application:
 *       type: object
 *       properties:
 *         _id:
 *           type: string
 *         artisan:
 *           type: string
 *         job:
 *           type: string
 *         message:
 *           type: string
 *         proposedPrice:
 *           type: number
 *           nullable: true
 *           description: Original artisan offer. Null until the initial offer is submitted.
 *           example: 25000
 *         agreedPrice:
 *           type: number
 *           nullable: true
 *           description: Final accepted negotiation price.
 *           example: 30000
 *         currentOffer:
 *           type: string
 *           nullable: true
 *           description: Reference to the current negotiation offer.
 *         status:
 *           type: string
 *           enum: [pending, negotiating, price_agreed, accepted, rejected, withdrawn]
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
 *         amount:
 *           type: number
 *           minimum: 5000
 *           example: 30000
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
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updatedAt:
 *           type: string
 *           format: date-time
 *
 *     ApplyForJobRequest:
 *       type: object
 *       required:
 *         - message
 *       properties:
 *         message:
 *           type: string
 *           example: I have five years of plumbing experience.
 *
 *     SubmitPriceOfferRequest:
 *       type: object
 *       required:
 *         - amount
 *       properties:
 *         amount:
 *           type: number
 *           minimum: 5000
 *           example: 30000
 *
 * /api/applications/apply/{jobId}:
 *   post:
 *     summary: Apply for a job
 *     description: >
 *       Allows an authenticated artisan to apply for an open job.
 *       The application creates a private conversation for negotiation.
 *       The artisan submits the initial price offer separately.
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
 *       '201':
 *         description: Application created successfully
 *       '400':
 *         description: Missing application message or attempting to apply to own job
 *       '401':
 *         description: Authentication required
 *       '404':
 *         description: Job not found
 *       '409':
 *         description: Job unavailable or artisan has already applied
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
 *       '200':
 *         description: Applications retrieved successfully
 *       '401':
 *         description: Authentication required
 *       '403':
 *         description: User does not own the job
 *       '404':
 *         description: Job not found
 *
 * /api/applications/accept/{applicationId}:
 *   patch:
 *     summary: Accept a negotiated application
 *     description: >
 *       Allows the customer who owns the job to accept the current pending
 *       artisan price offer. The accepted offer amount is deducted from
 *       the customer's wallet and secured in platform escrow. The job is
 *       assigned to the artisan and competing applications are rejected.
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
 *       '200':
 *         description: Application accepted and funds secured in escrow
 *       '400':
 *         description: Invalid offer amount, insufficient funds or job unavailable
 *       '401':
 *         description: Authentication required
 *       '404':
 *         description: Application unavailable or not found
 *       '409':
 *         description: Current offer unavailable or escrow already exists
 *       '503':
 *         description: Transaction outcome could not be confirmed
 *
 * /api/applications/{applicationId}/reject:
 *   patch:
 *     summary: Reject a pending application
 *     description: >
 *       Allows the customer who owns the job to reject an application
 *       whose current status is pending.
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
 *       '200':
 *         description: Application successfully rejected
 *       '400':
 *         description: Application is not pending
 *       '401':
 *         description: Authentication required
 *       '403':
 *         description: User does not own the job
 *       '404':
 *         description: Application not found
 *
 * /api/applications/{applicationId}/payment-status:
 *   get:
 *     summary: Check application payment status
 *     description: >
 *       Allows the customer who owns the job to verify whether the
 *       application acceptance payment is confirmed in escrow.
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
 *       '200':
 *         description: Payment status retrieved
 *       '400':
 *         description: Invalid application ID
 *       '401':
 *         description: Authentication required
 *       '403':
 *         description: User does not own the job
 *       '404':
 *         description: Application not found
 *       '500':
 *         description: Unable to retrieve payment status
 *
 * /api/applications/{applicationId}/offers:
 *   post:
 *     summary: Submit a price offer or counteroffer
 *     description: >
 *       Allows the customer and artisan involved in an application
 *       to negotiate the job price. The artisan must submit the initial
 *       offer. Participants must alternate offers, and each new offer
 *       supersedes the previous pending offer. The minimum offer is
 *       NGN 5,000. Offers are recorded in the application's private
 *       conversation.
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
 *       '201':
 *         description: Price offer submitted successfully
 *       '400':
 *         description: Invalid amount or initial offer submitted by the wrong participant
 *       '401':
 *         description: Authentication required
 *       '403':
 *         description: User is not an application participant
 *       '404':
 *         description: Application, job or active conversation not found
 *       '409':
 *         description: Job unavailable, previous offer unavailable or participant must wait
 *
 *   get:
 *     summary: Get price negotiation history
 *     description: >
 *       Retrieves all price offers for an application, ordered from
 *       oldest to newest. Only the customer who owns the job and the
 *       artisan who submitted the application can access the history.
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
 *       '200':
 *         description: Price offers retrieved successfully
 *       '400':
 *         description: Invalid application ID
 *       '401':
 *         description: Authentication required
 *       '403':
 *         description: User is not authorized to view the offers
 *       '404':
 *         description: Application not found
 *       '500':
 *         description: Failed to retrieve price offers
 */
