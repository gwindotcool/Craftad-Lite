
/**
 * @swagger
 * tags:
 *   name: Inspections
 *   description: Inspection requests and scheduling between customers and artisans
 */

/**
 * @swagger
 * /api/inspections/application/{applicationId}:
 *   post:
 *     summary: Request an inspection
 *     description: >
 *       Allows a customer or artisan involved in an application to request
 *       an inspection before final price agreement. Only one active inspection
 *       is allowed per application.
 *     tags: [Inspections]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: applicationId
 *         required: true
 *         schema:
 *           type: string
 *         description: ID of the application
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               location:
 *                 type: string
 *                 example: Lagos
 *               notes:
 *                 type: string
 *                 example: Please inspect the electrical wiring before final pricing.
 *     responses:
 *       201:
 *         description: Inspection requested successfully
 *       400:
 *         description: Invalid application, job status, or existing active inspection
 *       401:
 *         description: Authentication required
 */

/**
 * @swagger
 * /api/inspections/{inspectionId}/respond:
 *   patch:
 *     summary: Accept or decline an inspection request
 *     tags: [Inspections]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: inspectionId
 *         required: true
 *         schema:
 *           type: string
 *         description: ID of the inspection
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - response
 *             properties:
 *               response:
 *                 type: string
 *                 enum: [accepted, declined]
 *                 example: accepted
 *     responses:
 *       200:
 *         description: Inspection request response recorded
 *       400:
 *         description: Invalid response or inspection cannot be responded to
 *       401:
 *         description: Authentication required
 */

/**
 * @swagger
 * /api/inspections/{inspectionId}/propose-date:
 *   patch:
 *     summary: Propose an inspection date
 *     description: Either inspection participant can propose a future date after the request has been accepted.
 *     tags: [Inspections]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: inspectionId
 *         required: true
 *         schema:
 *           type: string
 *         description: ID of the inspection
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - proposedDate
 *             properties:
 *               proposedDate:
 *                 type: string
 *                 format: date-time
 *                 example: "2026-11-20T10:00:00.000Z"
 *     responses:
 *       200:
 *         description: Inspection date proposed successfully
 *       400:
 *         description: Invalid date or inspection is not eligible for a date proposal
 *       401:
 *         description: Authentication required
 */

/**
 * @swagger
 * /api/inspections/{inspectionId}/confirm-date:
 *   patch:
 *     summary: Accept or decline a proposed inspection date
 *     description: Only the participant who did not propose the current date can respond.
 *     tags: [Inspections]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: inspectionId
 *         required: true
 *         schema:
 *           type: string
 *         description: ID of the inspection
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - response
 *             properties:
 *               response:
 *                 type: string
 *                 enum: [accepted, declined]
 *                 example: accepted
 *     responses:
 *       200:
 *         description: Inspection date response recorded
 *       400:
 *         description: Invalid response or date proposal cannot be confirmed
 *       401:
 *         description: Authentication required
 */

/**
 * @swagger
 * /api/inspections/{inspectionId}/cancel:
 *   patch:
 *     summary: Cancel an active inspection
 *     description: Either the customer or artisan involved can cancel an inspection that has not been completed or declined.
 *     tags: [Inspections]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: inspectionId
 *         required: true
 *         schema:
 *           type: string
 *         description: ID of the inspection
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               reason:
 *                 type: string
 *                 example: Scheduling conflict
 *     responses:
 *       200:
 *         description: Inspection cancelled successfully
 *       400:
 *         description: Inspection cannot be cancelled or requester is not a participant
 *       401:
 *         description: Authentication required
 */
