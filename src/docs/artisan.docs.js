/**
 * @swagger
 * tags:
 *   name: Artisan
 *   description: Artisan profile management
 */

/**
 * @swagger
 * components:
 *   schemas:
 *
 *     ArtisanLocation:
 *       type: object
 *       required:
 *         - type
 *         - coordinates
 *       properties:
 *         type:
 *           type: string
 *           enum: [Point]
 *           example: Point
 *         coordinates:
 *           type: array
 *           minItems: 2
 *           maxItems: 2
 *           description: GeoJSON coordinates in [longitude, latitude] order.
 *           items:
 *             type: number
 *           example: [3.947, 7.377]
 *
 *     ArtisanProfile:
 *       type: object
 *       required:
 *         - user
 *         - skills
 *         - yearsOfExperience
 *         - location
 *       properties:
 *         _id:
 *           type: string
 *           example: "68c123456789abcdef123456"
 *         user:
 *           type: string
 *           description: ID of the user who owns this artisan profile.
 *           example: "68c987654321abcdef654321"
 *         skills:
 *           type: array
 *           minItems: 1
 *           items:
 *             type: string
 *           example: ["plumbing", "pipe repair"]
 *         yearsOfExperience:
 *           type: number
 *           minimum: 0
 *           example: 5
 *         bio:
 *           type: string
 *           example: "Experienced plumber specializing in residential plumbing repairs."
 *         serviceAreas:
 *           type: array
 *           items:
 *             type: string
 *           default: []
 *           example: ["Ikeja", "Yaba", "Lekki"]
 *         serviceRadiusKm:
 *           type: number
 *           minimum: 1
 *           default: 10
 *           example: 10
 *         location:
 *           $ref: "#/components/schemas/ArtisanLocation"
 *         ratingAverage:
 *           type: number
 *           minimum: 0
 *           maximum: 5
 *           default: 0
 *           example: 4.5
 *         totalJobsCompleted:
 *           type: number
 *           minimum: 0
 *           default: 0
 *           example: 25
 *         totalReviews:
 *           type: number
 *           minimum: 0
 *           default: 0
 *           example: 18
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updatedAt:
 *           type: string
 *           format: date-time
 *
 *     CreateArtisanProfileRequest:
 *       type: object
 *       required:
 *         - skills
 *         - yearsOfExperience
 *         - location
 *       properties:
 *         skills:
 *           type: array
 *           minItems: 1
 *           items:
 *             type: string
 *           example: ["plumbing", "pipe repair"]
 *         yearsOfExperience:
 *           type: number
 *           minimum: 0
 *           example: 5
 *         bio:
 *           type: string
 *           example: "Experienced plumber specializing in residential plumbing repairs."
 *         serviceAreas:
 *           type: array
 *           items:
 *             type: string
 *           example: ["Ikeja", "Yaba"]
 *         serviceRadiusKm:
 *           type: number
 *           minimum: 1
 *           default: 10
 *           example: 10
 *         location:
 *           $ref: "#/components/schemas/ArtisanLocation"
 *
 *     UpdateArtisanProfileRequest:
 *       type: object
 *       description: All fields are optional. Only supplied fields are updated.
 *       properties:
 *         skills:
 *           type: array
 *           minItems: 1
 *           items:
 *             type: string
 *           example: ["plumbing", "pipe repair", "water heater repair"]
 *         yearsOfExperience:
 *           type: number
 *           minimum: 0
 *           example: 6
 *         bio:
 *           type: string
 *           example: "Experienced plumber with residential and commercial experience."
 *         serviceAreas:
 *           type: array
 *           items:
 *             type: string
 *           example: ["Ikeja", "Yaba", "Lekki"]
 *         serviceRadiusKm:
 *           type: number
 *           minimum: 1
 *           example: 15
 *         location:
 *           $ref: "#/components/schemas/ArtisanLocation"
 */

/**
 * @swagger
 * /api/artisans/create:
 *   post:
 *     summary: Create artisan profile
 *     description: Creates an artisan profile for the authenticated user. The user ID is taken from the authentication token.
 *     tags: [Artisan]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: "#/components/schemas/CreateArtisanProfileRequest"
 *     responses:
 *       201:
 *         description: Artisan profile created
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
 *                   example: "Profile created"
 *                 profile:
 *                   $ref: "#/components/schemas/ArtisanProfile"
 *       400:
 *         description: An artisan profile already exists for this user.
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
 *                   example: "Artisan profile already exists"
 *       401:
 *         description: Authentication required.
 *       403:
 *         description: Only users with the artisan role can create an artisan profile.
 *       500:
 *         description: Internal server error or database validation error.
 */

/**
 * @swagger
 * /api/artisans/me:
 *   get:
 *     summary: Get current artisan profile
 *     description: Returns the profile belonging to the authenticated artisan.
 *     tags: [Artisan]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Artisan profile retrieved successfully.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 artisan:
 *                   $ref: "#/components/schemas/ArtisanProfile"
 *       401:
 *         description: Authentication required.
 *       403:
 *         description: Only users with the artisan role can access this endpoint.
 *       404:
 *         description: Artisan profile not found.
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
 *                   example: "Artisan profile not found"
 *       500:
 *         description: Internal server error.
 */

/**
 * @swagger
 * /api/artisans/update:
 *   patch:
 *     summary: Update artisan profile
 *     description: Updates the authenticated artisan's profile. Only fields included in the request are updated.
 *     tags: [Artisan]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: "#/components/schemas/UpdateArtisanProfileRequest"
 *     responses:
 *       200:
 *         description: Artisan profile updated successfully.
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
 *                   example: "Artisan profile updated successfully"
 *                 profile:
 *                   $ref: "#/components/schemas/ArtisanProfile"
 *       400:
 *         description: Skills were supplied as an empty or non-array value.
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
 *                   example: "At least one skill is required"
 *       401:
 *         description: Authentication required.
 *       403:
 *         description: Only users with the artisan role can update an artisan profile.
 *       404:
 *         description: Artisan profile not found.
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
 *                   example: "Artisan profile not found"
 *       500:
 *         description: Internal server error or database validation error.
 */

/**
 * @swagger
 * components:
 *   schemas:
 *
 *     PublicArtisanPortfolioImage:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *         url:
 *           type: string
 *           format: uri
 *         caption:
 *           type: string
 *         position:
 *           type: number
 *         uploadedAt:
 *           type: string
 *           format: date-time
 *
 *     PublicArtisanReview:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *         rating:
 *           type: number
 *           minimum: 1
 *           maximum: 5
 *         comment:
 *           type: string
 *         createdAt:
 *           type: string
 *           format: date-time
 *         reviewer:
 *           type: string
 *           example: Customer
 *
 *     PublicArtisan:
 *       type: object
 *       properties:
 *         artisanId:
 *           type: string
 *         displayName:
 *           type: string
 *         skills:
 *           type: array
 *           items:
 *             type: string
 *         yearsOfExperience:
 *           type: number
 *         bio:
 *           type: string
 *         serviceAreas:
 *           type: array
 *           items:
 *             type: string
 *         serviceRadiusKm:
 *           type: number
 *         ratingAverage:
 *           type: number
 *         totalReviews:
 *           type: number
 *         totalJobsCompleted:
 *           type: number
 *           description: Number of verified completed jobs.
 *         tier:
 *           type: string
 *         portfolio:
 *           type: array
 *           maxItems: 3
 *           items:
 *             $ref: "#/components/schemas/PublicArtisanPortfolioImage"
 *
 *     PublicArtisanDetail:
 *       allOf:
 *         - $ref: "#/components/schemas/PublicArtisan"
 *         - type: object
 *           properties:
 *             reviews:
 *               type: array
 *               items:
 *                 $ref: "#/components/schemas/PublicArtisanReview"
 *             portfolio:
 *               type: array
 *               items:
 *                 $ref: "#/components/schemas/PublicArtisanPortfolioImage"
 *
 *     UpdateArtisanVisibilityRequest:
 *       type: object
 *       required:
 *         - isPublic
 *       additionalProperties: false
 *       properties:
 *         isPublic:
 *           type: boolean
 *           example: true
 */

/**
 * @swagger
 * /api/artisans/public:
 *   get:
 *     summary: Discover public artisans
 *     description: Returns active artisans who have opted into public profile visibility. Supports pagination and optional skill and service-area filters. Private account information is excluded.
 *     tags: [Artisan]
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           minimum: 1
 *           default: 1
 *         description: Page number.
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 50
 *           default: 20
 *         description: Number of artisans per page.
 *       - in: query
 *         name: skill
 *         schema:
 *           type: string
 *         description: Filter artisans by skill.
 *       - in: query
 *         name: area
 *         schema:
 *           type: string
 *         description: Filter artisans by service area.
 *     responses:
 *       200:
 *         description: Public artisans retrieved successfully.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 artisans:
 *                   type: array
 *                   items:
 *                     $ref: "#/components/schemas/PublicArtisan"
 *                 pagination:
 *                   type: object
 *                   properties:
 *                     page:
 *                       type: integer
 *                     limit:
 *                       type: integer
 *                     total:
 *                       type: integer
 *                     totalPages:
 *                       type: integer
 *       500:
 *         description: Unable to retrieve public artisans.
 */

/**
 * @swagger
 * /api/artisans/public/{artisanId}:
 *   get:
 *     summary: Get a public artisan profile
 *     description: Returns the public profile, portfolio, and recent customer reviews of an active artisan who has enabled public visibility.
 *     tags: [Artisan]
 *     parameters:
 *       - in: path
 *         name: artisanId
 *         required: true
 *         schema:
 *           type: string
 *         description: Artisan user ID.
 *     responses:
 *       200:
 *         description: Public artisan profile retrieved successfully.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 artisan:
 *                   $ref: "#/components/schemas/PublicArtisanDetail"
 *       404:
 *         description: Public artisan profile not found.
 *       500:
 *         description: Unable to retrieve artisan profile.
 */

/**
 * @swagger
 * /api/artisans/me/visibility:
 *   patch:
 *     summary: Update public profile visibility
 *     description: Allows an authenticated artisan to enable or disable public visibility. Only the isPublic field is accepted.
 *     tags: [Artisan]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: "#/components/schemas/UpdateArtisanVisibilityRequest"
 *     responses:
 *       200:
 *         description: Public profile visibility updated successfully.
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
 *                 isPublic:
 *                   type: boolean
 *       400:
 *         description: Invalid request. Only a Boolean isPublic field is accepted.
 *       401:
 *         description: Authentication required.
 *       403:
 *         description: Only authenticated artisans can update visibility.
 *       404:
 *         description: Artisan profile not found.
 *       500:
 *         description: Unable to update public profile visibility.
 */
