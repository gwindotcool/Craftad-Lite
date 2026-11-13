/**
 * @swagger
 * tags:
 *   name: Escrow
 *   description: Customer escrow funding, release, disputes, and administrative resolution
 */

/**
 * @swagger
 * components:
 *   schemas:
 *     Escrow:
 *       type: object
 *       properties:
 *         _id:
 *           type: string
 *           example: "672a12345678901234567890"
 *         client:
 *           type: string
 *           description: Customer who funded the escrow
 *         artisan:
 *           type: string
 *           description: Artisan receiving the escrow payout
 *         job:
 *           type: string
 *         amount:
 *           type: number
 *           minimum: 5000
 *           example: 25000
 *         platformFee:
 *           type: number
 *           example: 1250
 *         reference:
 *           type: string
 *           example: "ESC-A1B2C3D4E5F6"
 *         paymentStatus:
 *           type: string
 *           enum: [pending, paid, failed]
 *           example: paid
 *         escrowStatus:
 *           type: string
 *           enum: [HELD, RELEASED, DISPUTED, REFUNDED, FORCED_RELEASED]
 *           example: HELD
 *         disputeReason:
 *           type: string
 *           nullable: true
 *         resolvedBy:
 *           type: string
 *           nullable: true
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updatedAt:
 *           type: string
 *           format: date-time
 *
 *     EscrowReasonRequest:
 *       type: object
 *       required:
 *         - reason
 *       properties:
 *         reason:
 *           type: string
 *           example: "The artisan did not finish the plumbing job as agreed."
 *
 *     EscrowResolutionRequest:
 *       type: object
 *       required:
 *         - resolution
 *       properties:
 *         resolution:
 *           type: string
 *           enum: [REFUNDED, FORCED_RELEASED]
 *           example: REFUNDED
 *
 *     EscrowResponse:
 *       type: object
 *       properties:
 *         success:
 *           type: boolean
 *           example: true
 *         message:
 *           type: string
 *         escrow:
 *           $ref: '#/components/schemas/Escrow'
 *
 *     EscrowError:
 *       type: object
 *       properties:
 *         success:
 *           type: boolean
 *           example: false
 *         message:
 *           type: string
 *           example: "Escrow record not found"
 */

/**
 * @swagger
 * /api/escrow/fund/{jobId}:
 *   post:
 *     summary: Fund escrow for an accepted job
 *     description: >
 *       Debits the customer's wallet, creates an escrow record, increases the
 *       platform escrow balance, records the funding transaction, and changes
 *       the job status to assigned. The customer must own the job and the job
 *       must have an accepted application. In the normal application-acceptance
 *       flow, escrow is already created when the customer accepts the artisan's
 *       final price offer, so this endpoint may return 409 if that has happened.
 *     tags: [Escrow]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: jobId
 *         required: true
 *         schema:
 *           type: string
 *         description: MongoDB ID of the job
 *     responses:
 *       200:
 *         description: Escrow funded successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EscrowResponse'
 *       400:
 *         description: Invalid customer or job ID, or invalid funding amount
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EscrowError'
 *       401:
 *         description: Authentication required
 *       403:
 *         description: The authenticated user does not own the job
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EscrowError'
 *       404:
 *         description: Job or customer wallet not found
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EscrowError'
 *       409:
 *         description: Job is not eligible, no accepted application exists, escrow already exists, or wallet balance is insufficient
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EscrowError'
 *       500:
 *         description: Internal server error while funding escrow
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EscrowError'
 */

/**
 * @swagger
 * /api/escrow/{id}/release:
 *   patch:
 *     summary: Release held escrow funds to the artisan
 *     description: >
 *       Allows the customer who funded the escrow to release it. The escrow
 *       must be in HELD state. The controller credits the artisan wallet,
 *       deducts a 5% platform fee, updates the platform escrow balance,
 *       records the payout and fee transactions, and sets the job status to
 *       completed. This is a separate release path from the customer job
 *       confirmation endpoint.
 *     tags: [Escrow]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: MongoDB ID of the escrow record
 *     responses:
 *       200:
 *         description: Escrow released and artisan wallet credited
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
 *                   example: "Escrow released successfully. Funds transferred to artisan wallet."
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Only the customer who funded the escrow can release it
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EscrowError'
 *       404:
 *         description: Escrow record not found
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EscrowError'
 *       409:
 *         description: Escrow is not in HELD state
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EscrowError'
 *       500:
 *         description: Internal server error, associated job or wallet missing, or platform escrow balance unavailable
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EscrowError'
 */

/**
 * @swagger
 * /api/escrow/{id}/dispute:
 *   patch:
 *     summary: Raise a dispute against held escrow
 *     description: >
 *       Allows the customer who funded the escrow to dispute it while its
 *       status is HELD. A non-empty reason is required. The controller changes
 *       the escrow status to DISPUTED and stores the reason. It does not move
 *       the funds out of the platform escrow balance.
 *     tags: [Escrow]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: MongoDB ID of the escrow record
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/EscrowReasonRequest'
 *     responses:
 *       200:
 *         description: Dispute raised and escrow marked as DISPUTED
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EscrowResponse'
 *       400:
 *         description: Missing dispute reason, unauthorized customer, or escrow is not in HELD state
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EscrowError'
 *       401:
 *         description: Authentication required
 *       500:
 *         description: Internal server error, including an escrow record that cannot be found
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EscrowError'
 */

/**
 * @swagger
 * /api/escrow/{id}/resolve:
 *   patch:
 *     summary: Resolve a disputed escrow
 *     description: >
 *       Allows an authenticated, active admin to resolve an escrow whose
 *       status is DISPUTED. The accepted resolutions are REFUNDED and
 *       FORCED_RELEASED. REFUNDED credits the customer with the full escrow
 *       amount. FORCED_RELEASED credits the artisan after deducting a 5%
 *       platform fee. The controller records the financial transactions,
 *       updates the platform escrow balance, and records the resolving admin.
 *       The route currently uses protectAdmin without restrictTo, so it does
 *       not enforce a super_admin-only role restriction.
 *     tags: [Escrow]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: MongoDB ID of the escrow record
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/EscrowResolutionRequest'
 *     responses:
 *       200:
 *         description: Dispute resolved and funds transferred
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EscrowResponse'
 *       400:
 *         description: Invalid escrow ID or unsupported resolution value
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EscrowError'
 *       401:
 *         description: Admin authentication failed or admin account is inactive
 *       404:
 *         description: Escrow record not found
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EscrowError'
 *       409:
 *         description: Escrow is not in DISPUTED state
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EscrowError'
 *       500:
 *         description: Internal server error while resolving the dispute
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EscrowError'
 */
