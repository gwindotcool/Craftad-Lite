
/**
 * @swagger
 * tags:
 *   - name: Admin Authentication
 *     description: Admin registration and login
 *   - name: Admin Dashboard
 *     description: Platform administration metrics
 *   - name: Admin Escrows
 *     description: Escrow oversight and administrative actions
 *   - name: Admin Transactions
 *     description: Marketplace transaction oversight
 *   - name: Admin Users
 *     description: User moderation and artisan verification
 *
 * components:
 *   schemas:
 *     AdminLoginRequest:
 *       type: object
 *       required:
 *         - email
 *         - password
 *       properties:
 *         email:
 *           type: string
 *           format: email
 *           example: admin@craftad.com
 *         password:
 *           type: string
 *           example: SecurePassword123
 *
 *     AdminRegisterRequest:
 *       type: object
 *       required:
 *         - name
 *         - email
 *         - password
 *       properties:
 *         name:
 *           type: string
 *           example: Craftad Administrator
 *         email:
 *           type: string
 *           format: email
 *           example: admin@craftad.com
 *         password:
 *           type: string
 *           minLength: 8
 *           example: SecurePassword123
 *         role:
 *           type: string
 *           enum: [super_admin, moderator]
 *           default: moderator
 *           description: Role assigned to subsequent admin accounts. The first registered admin is always super_admin.
 *
 *     AdminStatusRequest:
 *       type: object
 *       required:
 *         - isActive
 *       properties:
 *         isActive:
 *           type: boolean
 *           example: false
 *
 *     ArtisanVerificationRequest:
 *       type: object
 *       required:
 *         - isVerified
 *       properties:
 *         isVerified:
 *           type: boolean
 *           example: true
 *
 * /api/admin/auth/login:
 *   post:
 *     summary: Admin login
 *     description: >
 *       Authenticates an active admin account and returns a JWT valid
 *       for one day. Suspended admin accounts cannot log in.
 *     tags: [Admin Authentication]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/AdminLoginRequest'
 *     responses:
 *       '200':
 *         description: Admin authenticated successfully
 *       '400':
 *         description: Email or password missing
 *       '401':
 *         description: Invalid email or password
 *       '403':
 *         description: Admin account suspended
 *       '500':
 *         description: Server error
 *
 * /api/admin/auth/register:
 *   post:
 *     summary: Register an admin account
 *     description: >
 *       Creates the first platform administrator without authentication
 *       when no admin accounts exist. The first account is automatically
 *       assigned the super_admin role. Once an admin exists, only an
 *       authenticated super_admin can register additional administrators.
 *       Subsequent accounts default to moderator unless another valid
 *       role is supplied.
 *     tags: [Admin Authentication]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/AdminRegisterRequest'
 *     responses:
 *       '201':
 *         description: Admin account created successfully
 *       '400':
 *         description: Admin email already exists
 *       '401':
 *         description: Authentication required for subsequent registrations
 *       '403':
 *         description: Only a super admin can register additional administrators
 *       '500':
 *         description: Registration failed
 *
 * /api/admin/dashboard-stats:
 *   get:
 *     summary: Get admin dashboard statistics
 *     description: >
 *       Returns total platform users, active held escrows, total escrow
 *       volume, total platform fees and monthly volume and fee chart data.
 *       Available to authenticated active administrators.
 *     tags: [Admin Dashboard]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       '200':
 *         description: Dashboard statistics retrieved successfully
 *       '401':
 *         description: Missing, invalid or inactive admin authentication
 *       '500':
 *         description: Failed to retrieve dashboard statistics
 *
 * /api/admin/escrows:
 *   get:
 *     summary: Get all platform escrows
 *     description: >
 *       Retrieves all escrow records, including populated job, customer
 *       and artisan information, ordered by creation date with newest first.
 *       Available to authenticated active administrators.
 *     tags: [Admin Escrows]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       '200':
 *         description: Escrows retrieved successfully
 *       '401':
 *         description: Missing, invalid or inactive admin authentication
 *       '500':
 *         description: Failed to retrieve escrows
 *
 * /api/admin/escrows/{id}/force-release:
 *   post:
 *     summary: Force-release an escrow
 *     description: >
 *       Allows a super_admin to force-release a held escrow to the artisan.
 *       The artisan receives the escrow amount minus the platform fee.
 *       Only escrows with HELD status can be force-released.
 *     tags: [Admin Escrows]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       '200':
 *         description: Escrow force-released successfully
 *       '401':
 *         description: Missing, invalid or inactive admin authentication
 *       '403':
 *         description: Super admin permission required
 *       '404':
 *         description: Active held escrow not found
 *       '500':
 *         description: Failed to force-release escrow
 *
 * /api/admin/escrows/{id}/refund:
 *   post:
 *     summary: Refund an escrow
 *     description: >
 *       Allows a super_admin to refund an escrow to the customer.
 *       Escrows with HELD or DISPUTED status can be refunded.
 *     tags: [Admin Escrows]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       '200':
 *         description: Escrow refunded successfully
 *       '401':
 *         description: Missing, invalid or inactive admin authentication
 *       '403':
 *         description: Super admin permission required
 *       '404':
 *         description: Valid escrow not found for refund
 *       '500':
 *         description: Failed to refund escrow
 *
 * /api/admin/transactions:
 *   get:
 *     summary: Get all marketplace transactions
 *     description: >
 *       Retrieves all marketplace transactions, including populated user
 *       information, ordered by creation date with newest first.
 *       Available to authenticated active administrators.
 *     tags: [Admin Transactions]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       '200':
 *         description: Transactions retrieved successfully
 *       '401':
 *         description: Missing, invalid or inactive admin authentication
 *       '500':
 *         description: Failed to retrieve transactions
 *
 * /api/admin/users:
 *   get:
 *     summary: Get all platform users
 *     description: >
 *       Retrieves platform users without returning password fields.
 *       Results are ordered by creation date with newest first.
 *       Optional filters include role, account status and a case-insensitive
 *       search across email and full name. Available to authenticated
 *       active administrators.
 *     tags: [Admin Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: role
 *         required: false
 *         schema:
 *           type: string
 *         description: Filter by the user's role.
 *       - in: query
 *         name: status
 *         required: false
 *         schema:
 *           type: string
 *           enum: [active, suspended]
 *         description: Filter by account activation status.
 *       - in: query
 *         name: search
 *         required: false
 *         schema:
 *           type: string
 *         description: Case-insensitive search across user email and full name.
 *     responses:
 *       '200':
 *         description: Users retrieved successfully
 *       '401':
 *         description: Missing, invalid or inactive admin authentication
 *       '500':
 *         description: Failed to retrieve users
 *
 * /api/admin/users/{userId}/status:
 *   patch:
 *     summary: Activate or suspend a user
 *     description: >
 *       Allows an authenticated active administrator to activate or suspend
 *       a platform user account by setting isActive to true or false.
 *     tags: [Admin Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/AdminStatusRequest'
 *     responses:
 *       '200':
 *         description: User account status updated successfully
 *       '400':
 *         description: isActive must be a boolean
 *       '401':
 *         description: Missing, invalid or inactive admin authentication
 *       '404':
 *         description: User not found
 *       '500':
 *         description: Failed to update user status
 *
 * /api/admin/users/{userId}/verify:
 *   patch:
 *     summary: Verify or unverify an artisan
 *     description: >
 *       Allows an authenticated active administrator to change an artisan's
 *       verification status. Verification applies only to users whose role
 *       is artisan. The requested value must differ from the current value.
 *     tags: [Admin Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ArtisanVerificationRequest'
 *     responses:
 *       '200':
 *         description: Artisan verification status updated successfully
 *       '400':
 *         description: Invalid verification value, non-artisan user or status unchanged
 *       '401':
 *         description: Missing, invalid or inactive admin authentication
 *       '404':
 *         description: User not found
 *       '500':
 *         description: Failed to update artisan verification
 */
