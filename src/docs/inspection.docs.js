
/**
 * @swagger
 * tags:
 *   - name: Inspections
 *     description: Inspection requests and scheduling
 *
 * components:
 *   schemas:
 *     Inspection:
 *       type: object
 *       properties:
 *         _id:
 *           type: string
 *         application:
 *           type: string
 *         job:
 *           type: string
 *         customer:
 *           type: string
 *         artisan:
 *           type: string
 *         requestedBy:
 *           type: string
 *         status:
 *           type: string
 *           enum: [requested, accepted, declined, scheduled, completed, cancelled]
 *         proposedDate:
 *           type: string
 *           format: date-time
 *           nullable: true
 *         proposedBy:
 *           type: string
 *           nullable: true
 *         dateProposalStatus:
 *           type: string
 *           enum: [pending, accepted, declined]
 *           nullable: true
 *         scheduledDate:
 *           type: string
 *           format: date-time
 *           nullable: true
 *         fee:
 *           type: number
 *           nullable: true
 *         costBearer:
 *           type: string
 *           enum: [customer, artisan, none]
 *           nullable: true
 *         paymentStatus:
 *           type: string
 *           enum: [not_required, pending, paid, refunded]
 *         paymentReference:
 *           type: string
 *           nullable: true
 *         paidAt:
 *           type: string
 *           format: date-time
 *           nullable: true
 *         refundedAt:
 *           type: string
 *           format: date-time
 *           nullable: true
 *         location:
 *           type: string
 *         notes:
 *           type: string
 *         completedAt:
 *           type: string
 *           format: date-time
 *           nullable: true
 *         cancelledBy:
 *           type: string
 *           nullable: true
 *         cancelledAt:
 *           type: string
 *           format: date-time
 *           nullable: true
 *         cancellationReason:
 *           type: string
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updatedAt:
 *           type: string
 *           format: date-time
 *
 *     RequestInspection:
 *       type: object
 *       properties:
 *         location:
 *           type: string
 *           example: 12 Allen Avenue, Ikeja
 *         notes:
 *           type: string
 *           example: Please inspect the electrical wiring before we agree on the final price.
 *
 *     RespondToInspection:
 *       type: object
 *       required:
 *         - response
 *       properties:
 *         response:
 *           type: string
 *           enum: [accepted, declined]
 *
 *     ProposeInspectionDate:
 *       type: object
 *       required:
 *         - proposedDate
 *       properties:
 *         proposedDate:
 *           type: string
 *           format: date-time
 *           example: "2026-12-01T10:00:00.000Z"
 *
 *     ConfirmInspectionDate:
 *       type: object
 *       required:
 *         - response
 *       properties:
 *         response:
 *           type: string
 *           enum: [accepted, declined]
 *
 *     CancelInspection:
 *       type: object
 *       properties:
 *         reason:
 *           type: string
 *           example: The customer and artisan agreed to postpone the inspection.
 *
 * /api/inspections/application/{applicationId}:
 *   post:
 *     summary: Request an inspection
 *     description: >
 *       Allows the customer or artisan associated with an application
 *       to request an inspection while the job is open and the application
 *       is pending, negotiating or price_agreed. Only one active inspection
 *       may exist per application. The requester cannot respond to their
 *       own inspection request.
 *     tags: [Inspections]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: applicationId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/RequestInspection'
 *     responses:
 *       '201':
 *         description: Inspection requested successfully
 *       '400':
 *         description: Invalid request, unauthorized participant, unavailable job or existing active inspection
 *       '401':
 *         description: Authentication required
 *
 * /api/inspections/{inspectionId}/respond:
 *   patch:
 *     summary: Accept or decline an inspection request
 *     description: >
 *       Allows the other participant in the application to accept or
 *       decline a requested inspection. The original requester cannot
 *       respond to their own request.
 *     tags: [Inspections]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: inspectionId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/RespondToInspection'
 *     responses:
 *       '200':
 *         description: Inspection request response recorded
 *       '400':
 *         description: Invalid response, unauthorized participant or inspection is no longer awaiting a response
 *       '401':
 *         description: Authentication required
 *
 * /api/inspections/{inspectionId}/propose-date:
 *   patch:
 *     summary: Propose an inspection date
 *     description: >
 *       Allows either participant to propose a future inspection date
 *       after the inspection request has been accepted. A new proposal
 *       cannot be submitted while another date proposal is awaiting
 *       a response.
 *     tags: [Inspections]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: inspectionId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ProposeInspectionDate'
 *     responses:
 *       '200':
 *         description: Inspection date proposed successfully
 *       '400':
 *         description: Invalid date, unauthorized participant or inspection is not eligible for date proposals
 *       '401':
 *         description: Authentication required
 *
 * /api/inspections/{inspectionId}/confirm-date:
 *   patch:
 *     summary: Accept or decline a proposed inspection date
 *     description: >
 *       Allows the participant who did not propose the current date
 *       to accept or decline it. Accepting the proposal schedules
 *       the inspection. Declining leaves the inspection accepted,
 *       allowing another date to be proposed.
 *     tags: [Inspections]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: inspectionId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ConfirmInspectionDate'
 *     responses:
 *       '200':
 *         description: Inspection date response recorded
 *       '400':
 *         description: Invalid response, unauthorized participant, own proposal or unavailable date proposal
 *       '401':
 *         description: Authentication required
 *
 * /api/inspections/{inspectionId}/cancel:
 *   patch:
 *     summary: Cancel an active inspection
 *     description: >
 *       Allows either the customer or artisan associated with an inspection
 *       to cancel it while its status is requested, accepted or scheduled.
 *       An optional cancellation reason can be provided.
 *     tags: [Inspections]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: inspectionId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/CancelInspection'
 *     responses:
 *       '200':
 *         description: Inspection cancelled successfully
 *       '400':
 *         description: Inspection not found, unauthorized participant or inspection is no longer active
 *       '401':
 *         description: Authentication required
 */
