/**
 * @swagger
 * tags:
 *   - name: Transactions
 *     description: Authenticated user transaction history
 *
 * /api/transactions/my:
 *   get:
 *     summary: Get my transactions
 *     description: Returns transactions associated with the currently authenticated user, ordered from newest to oldest. Transactions without an associated user are not included.
 *     tags:
 *       - Transactions
 *     security:
 *       - bearerAuth: []
 *
 *     responses:
 *       200:
 *         description: Transactions retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required:
 *                 - success
 *                 - count
 *                 - transactions
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 count:
 *                   type: integer
 *                   example: 2
 *                 transactions:
 *                   type: array
 *                   items:
 *                     $ref: "#/components/schemas/Transaction"
 *
 *       401:
 *         description: Unauthorized - authentication is required
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Not authorized, no token"
 *
 *       500:
 *         description: Internal server error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *                   example: "Internal server error"
 */
