const mongoose = require("mongoose");
const crypto = require("crypto");

const Job = require("../models/Job");
const Application = require("../models/Application");
const ArtisanProfile = require("../models/ArtisanProfile");
const createNotification = require("../utils/notification");

const PlatformWallet = require("../models/PlatformWallet");
const Wallet = require("../models/Wallet");
const Transaction = require("../models/Transaction");
const Escrow = require("../models/Escrow");

const Conversation = require("../models/Conversation");
const Message = require("../models/Message");
const PriceOffer = require("../models/PriceOffer");

const {
    reconcileApplicationAcceptance
} = require("../services/paymentReconciliationService");

const {
    submitOffer
} = require("../services/priceOfferService");
const {
    getPublicArtisanSummaries
} = require("../services/artisanProfileService");


/* =========================================================
   SHARED HELPERS
========================================================= */

const MINIMUM_OFFER_AMOUNT = 5000;

const isValidId = (id) => mongoose.isValidObjectId(id);

const getUserId = (req) => {
    const id = req.user?.id || req.user?._id;

    if (!id || !isValidId(id)) {
        const error = new Error("Authentication required.");
        error.statusCode = 401;
        throw error;
    }

    return new mongoose.Types.ObjectId(id);
};

const createHttpError = (message, statusCode = 400) => {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
};

const sendError = (res, error, fallbackMessage) => {
    const statusCode = error.statusCode || 500;

    if (statusCode >= 500) {
        console.error("[Application Controller Error]", error);
    }

    return res.status(statusCode).json({
        success: false,
        message: statusCode >= 500
            ? fallbackMessage
            : error.message
    });
};

const notifySafely = async (notification) => {
    try {
        await createNotification(notification);
    } catch (error) {
        // Notification failures must never undo committed business operations.
        console.error("[Application Notification Error]", error.message);
    }
};
const isDuplicateKeyError = (error) => error?.code === 11000;

const isDuplicateApplicationError = (error) => {
    if (error?.code !== 11000) {
        return false;
    }

    const keyPattern = error.keyPattern || {};

    return (
        keyPattern.artisan === 1 &&
        keyPattern.job === 1
    );
};

const hasErrorLabel = (error, label) => {
    return (
        error?.hasErrorLabel?.(label) ||
        error?.errorLabels?.includes(label)
    );
};


/* =========================================================
   1. APPLY FOR A JOB
   POST /api/applications/apply/:jobId
========================================================= */

exports.applyForJob = async (req, res) => {
    let session;

    try {
        const artisanId = getUserId(req);
        const { jobId } = req.params;
        const { message } = req.body;

        if (!isValidId(jobId)) {
            throw createHttpError("Invalid job ID.", 400);
        }

        if (req.user.role !== "artisan") {
            throw createHttpError(
                "Only artisans can apply for jobs.",
                403
            );
        }

        if (
            typeof message !== "string" ||
            !message.trim()
        ) {
            throw createHttpError(
                "An application message is required.",
                400
            );
        }

        session = await mongoose.startSession();

        let createdApplication;
        let customerId;
        let jobTitle;

        await session.withTransaction(async () => {
            const job = await Job.findById(jobId).session(session);

            if (!job) {
                throw createHttpError("Job not found.", 404);
            }

            if (job.status !== "open" || job.assignedArtisan) {
                throw createHttpError(
                    "This job is no longer accepting applications.",
                    409
                );
            }

            if (job.customer.toString() === artisanId.toString()) {
                throw createHttpError(
                    "You cannot apply for your own job.",
                    403
                );
            }

            const existingApplication = await Application.findOne({
                job: job._id,
                artisan: artisanId
            }).session(session);

            if (existingApplication) {
                throw createHttpError(
                    "You have already applied for this job.",
                    409
                );
            }

            /*
             * This conditional write is important.
             *
             * It serializes competing applications against the same job.
             * If another transaction has already assigned or closed the job,
             * this update will not match.
             */
            const jobLock = await Job.updateOne(
                {
                    _id: job._id,
                    status: "open",
                    assignedArtisan: null
                },
                {
                    $inc: {
                        applicationRevision: 1
                    }
                },
                {
                    session
                }
            );

            if (jobLock.matchedCount !== 1) {
                throw createHttpError(
                    "This job is no longer accepting applications.",
                    409
                );
            }

            const [application] = await Application.create(
                [
                    {
                        artisan: artisanId,
                        job: job._id,
                        message: message.trim(),
                        proposedPrice: null,
                        status: "pending"
                    }
                ],
                { session }
            );

            const [conversation] = await Conversation.create(
                [
                    {
                        application: application._id,
                        job: job._id,
                        customer: job.customer,
                        artisan: artisanId,
                        lastMessage: message.trim(),
                        isClosed: false
                    }
                ],
                { session }
            );

            const [openingMessage] = await Message.create(
                [
                    {
                        conversation: conversation._id,
                        job: job._id,
                        sender: artisanId,
                        recipient: job.customer,
                        type: "text",
                        text: message.trim()
                    }
                ],
                { session }
            );

// Keep the conversation timestamp identical to its first message.
            conversation.lastMessageAt = openingMessage.createdAt;
            await conversation.save({ session });

            createdApplication = application;
            customerId = job.customer;
            jobTitle = job.title;
        });

        await notifySafely({
            user: customerId,
            sender: artisanId,
            type: "JOB_APPLICATION",
            title: "New Job Application",
            message: `An artisan has applied for your job: ${jobTitle}.`,
            job: createdApplication.job
        });

        return res.status(201).json({
            success: true,
            message: "Application submitted successfully.",
            application: createdApplication
        });

    } catch (error) {
        if (isDuplicateApplicationError(error)) {
            return res.status(409).json({
                success: false,
                message: "You have already applied for this job."
            });
        }

        if (error?.code === 11000) {
            console.error("[Application Duplicate Key Error]", {
                keyPattern: error.keyPattern,
                keyValue: error.keyValue,
                message: error.message
            });
        }

        return sendError(
            res,
            error,
            "Unable to submit your application."
        );

    } finally {
        if (session) {
            await session.endSession();
        }
    }
};


/* =========================================================
   2. GET APPLICATIONS FOR A CUSTOMER'S JOB
   GET /api/applications/job/:jobId
========================================================= */

exports.getJobApplications = async (req, res) => {
    try {
        const customerId = getUserId(req);
        const { jobId } = req.params;

        if (!isValidId(jobId)) {
            throw createHttpError("Invalid job ID.", 400);
        }

        const job = await Job.findById(jobId).select(
            "_id customer status assignedArtisan"
        );

        if (!job) {
            throw createHttpError("Job not found.", 404);
        }

        if (job.customer.toString() !== customerId.toString()) {
            throw createHttpError(
                "You are not authorized to view these applications.",
                403
            );
        }

        let applications = await Application.find({
            job: job._id
        })
            .populate("artisan", "fullName email role")
            .populate({
                path: "currentOffer",
                select: "amount status proposedBy createdAt",
                populate: {
                    path: "proposedBy",
                    select: "fullName role"
                }
            })
            .sort({ createdAt: -1 })
            .lean();
// Add public-safe artisan reputation data to customer application cards.
        if (applications.length > 0) {
            const artisanUserIds = applications
                .map((application) => application.artisan?._id)
                .filter(Boolean);

            const reputationByArtisan =
                await getPublicArtisanSummaries(artisanUserIds);

            applications = applications.map((application) => {
                const artisanId = application.artisan?._id?.toString();

                if (!artisanId || !application.artisan) {
                    return application;
                }

                return {
                    ...application,
                    artisan: {
                        ...application.artisan,
                        reputation: reputationByArtisan.get(artisanId) || null
                    }
                };
            });
        }
        return res.status(200).json({
            success: true,
            count: applications.length,
            applications
        });

    } catch (error) {
        return sendError(
            res,
            error,
            "Unable to retrieve job applications."
        );
    }
};


/* =========================================================
   3. GET THE LOGGED-IN ARTISAN'S APPLICATION FOR A JOB
   GET /api/applications/my/:jobId
========================================================= */

exports.getMyJobApplication = async (req, res) => {
    try {
        const artisanId = getUserId(req);
        const { jobId } = req.params;

        if (!isValidId(jobId)) {
            throw createHttpError("Invalid job ID.", 400);
        }

        const application = await Application.findOne({
            job: jobId,
            artisan: artisanId
        })
            .populate("artisan", "fullName role")
            .populate({
                path: "currentOffer",
                select: "amount status proposedBy createdAt",
                populate: {
                    path: "proposedBy",
                    select: "fullName role"
                }
            })
            .lean();

        return res.status(200).json({
            success: true,
            application
        });

    } catch (error) {
        return sendError(
            res,
            error,
            "Unable to retrieve your application."
        );
    }
};


/* =========================================================
   4. ACCEPT AN APPLICATION
   PATCH /api/applications/accept/:applicationId
========================================================= */

exports.acceptApplication = async (req, res) => {
    let session;

    try {
        const actorId = getUserId(req);
        const { applicationId } = req.params;

        if (!isValidId(applicationId)) {
            throw createHttpError("Invalid application ID.", 400);
        }

        if (!["customer", "artisan"].includes(req.user.role)) {
            throw createHttpError(
                "You are not authorized to accept this application.",
                403
            );
        }

        session = await mongoose.startSession();

        let result;

        await session.withTransaction(async () => {
            /*
             * Only a negotiating application can be accepted.
             */
            const application = await Application.findOne({
                _id: applicationId,
                status: "negotiating"
            }).session(session);

            if (!application) {
                throw createHttpError(
                    "Application not found or not available for acceptance.",
                    404
                );
            }

            const job = await Job.findById(application.job).session(session);

            if (!job) {
                throw createHttpError("Associated job not found.", 404);
            }

            const isCustomer =
                job.customer.toString() === actorId.toString();

            const isArtisan =
                application.artisan.toString() === actorId.toString();

            if (!isCustomer && !isArtisan) {
                throw createHttpError(
                    "You are not authorized to accept this application.",
                    403
                );
            }

            /*
             * The job must still be available.
             */
            if (job.status !== "open" || job.assignedArtisan) {
                throw createHttpError(
                    "This job has already been assigned or closed.",
                    409
                );
            }

            /*
             * currentOffer is the latest pending negotiation offer.
             * proposedPrice is deliberately not used here because it
             * represents only the original artisan proposal.
             */
            if (!application.currentOffer) {
                throw createHttpError(
                    "There is no active price offer to accept.",
                    400
                );
            }

            const finalOffer = await PriceOffer.findOne({
                _id: application.currentOffer,
                application: application._id,
                status: "pending"
            }).session(session);

            if (!finalOffer) {
                throw createHttpError(
                    "The current price offer is no longer pending.",
                    409
                );
            }

            /*
             * Participants must accept the other participant's offer.
             *
             * Customer accepts artisan offer.
             * Artisan accepts customer counteroffer.
             */
            const expectedProposerId = isCustomer
                ? application.artisan
                : job.customer;

            if (
                finalOffer.proposedBy.toString() !==
                expectedProposerId.toString()
            ) {
                throw createHttpError(
                    "Only the other participant's current offer can be accepted.",
                    400
                );
            }
            if (isArtisan && req.body?.confirmTravel !== true) {
                throw createHttpError(
                    "You must confirm that you can travel to the customer's job location before accepting this counteroffer.",
                    400
                );
            }
            const amount = Number(finalOffer.amount);

            if (
                !Number.isFinite(amount) ||
                amount < MINIMUM_OFFER_AMOUNT
            ) {
                throw createHttpError(
                    "The final offer amount is invalid.",
                    400
                );
            }

            /*
             * Never invent an artisan's location.
             * The profile must already exist and belong to this artisan.
             */
            const artisanProfile = await ArtisanProfile.findOne({
                user: application.artisan
            }).session(session);

            if (!artisanProfile) {
                throw createHttpError(
                    "The artisan must complete their profile before this application can be accepted.",
                    409
                );
            }

            if (
                !artisanProfile.location ||
                artisanProfile.location.type !== "Point" ||
                !Array.isArray(artisanProfile.location.coordinates) ||
                artisanProfile.location.coordinates.length !== 2
            ) {
                throw createHttpError(
                    "The artisan profile has an invalid service location. Ask the artisan to update their profile.",
                    409
                );
            }

            /*
             * Check for an existing escrow before making financial changes.
             * The unique job index remains the final duplicate protection.
             */
            const existingEscrow = await Escrow.findOne({
                job: job._id
            }).session(session);

            if (existingEscrow) {
                throw createHttpError(
                    "An escrow record already exists for this job.",
                    409
                );
            }

            /*
             * Assign the job conditionally.
             * This prevents two applications from winning the same job.
             */
            const jobUpdate = {
                status: "assigned",
                agreedPrice: amount,
                assignedArtisan: artisanProfile._id
            };

            if (isArtisan) {
                jobUpdate.travelConfirmation = {
                    confirmedBy: actorId,
                    confirmedAt: new Date(),
                    jobLocation: job.location
                };
            }

            const assignedJob = await Job.findOneAndUpdate(
                {
                    _id: job._id,
                    customer: job.customer,
                    status: "open",
                    assignedArtisan: null
                },
                {
                    $set: jobUpdate
                },
                {
                    new: true,
                    session
                }
            );
            if (!assignedJob) {
                throw createHttpError(
                    "Another application has already been accepted for this job.",
                    409
                );
            }

            /*
             * Debit the customer's wallet by the full agreed amount.
             * The conditional balance check prevents overdrafts.
             */
            const customerWallet = await Wallet.findOneAndUpdate(
                {
                    user: job.customer,
                    balance: { $gte: amount }
                },
                {
                    $inc: {
                        balance: -amount
                    }
                },
                {
                    new: true,
                    session
                }
            );

            if (!customerWallet) {
                throw createHttpError(
                    "Insufficient wallet balance. Please fund your wallet before accepting this application.",
                    400
                );
            }

            /*
             * Fund platform escrow with the full amount.
             * The 5% platform fee is calculated later during release.
             */
            const platformWallet = await PlatformWallet.findOneAndUpdate(
                {
                    key: "main"
                },
                {
                    $inc: {
                        escrowBalance: amount
                    },
                    $setOnInsert: {
                        balance: 0,
                        totalFees: 0
                    }
                },
                {
                    new: true,
                    upsert: true,
                    session,
                    setDefaultsOnInsert: true
                }
            );

            if (!platformWallet) {
                throw new Error("Unable to update the platform wallet.");
            }

            const escrowReference =
                `ESC-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;

            const [escrow] = await Escrow.create(
                [
                    {
                        client: job.customer,
                        artisan: application.artisan,
                        job: job._id,
                        amount,
                        reference: escrowReference,
                        paymentStatus: "paid",
                        escrowStatus: "HELD",
                        platformFee: 0,
                    }
                ],
                { session }
            );

            await Transaction.create(
                [
                    {
                        user: job.customer,
                        job: job._id,
                        amount,
                        type: "job_payment_escrow",
                        status: "successful",
                        reference: escrowReference,
                        description: "Customer payment secured in job escrow."
                    }
                ],
                { session }
            );

            /*
             * Mark the final offer accepted.
             * The conditional update prevents accepting an offer that
             * another request has already changed.
             */
            const acceptedOffer = await PriceOffer.updateOne(
                {
                    _id: finalOffer._id,
                    application: application._id,
                    status: "pending",
                    proposedBy: { $ne: actorId }
                },
                {
                    $set: {
                        status: "accepted",
                        respondedBy: actorId,
                        respondedAt: new Date()
                    }
                },
                { session }
            );

            if (acceptedOffer.modifiedCount !== 1) {
                throw createHttpError(
                    "The price offer has already been responded to.",
                    409
                );
            }

            /*
             * Claim the application conditionally.
             * If a rejection or another acceptance wins, the transaction
             * must abort and all financial changes above are rolled back.
             */
            const acceptedApplication = await Application.updateOne(
                {
                    _id: application._id,
                    status: "negotiating",
                    currentOffer: finalOffer._id
                },
                {
                    $set: {
                        status: "accepted",
                        agreedPrice: amount
                    }
                },
                { session }
            );

            if (acceptedApplication.modifiedCount !== 1) {
                throw createHttpError(
                    "This application has already been processed.",
                    409
                );
            }

            /*
             * Reject all competing applications for this job.
             */
            const competingApplications = await Application.find({
                job: job._id,
                _id: { $ne: application._id },
                status: {
                    $in: ["pending", "negotiating", "price_agreed"]
                }
            })
                .select("_id")
                .session(session);

            const competingIds = competingApplications.map(
                (item) => item._id
            );

            if (competingIds.length > 0) {
                await Application.updateMany(
                    {
                        _id: { $in: competingIds },
                        status: {
                            $in: ["pending", "negotiating", "price_agreed"]
                        }
                    },
                    {
                        $set: {
                            status: "rejected"
                        }
                    },
                    { session }
                );

                await Conversation.updateMany(
                    {
                        application: { $in: competingIds }
                    },
                    {
                        $set: {
                            isClosed: true
                        }
                    },
                    { session }
                );

                await PriceOffer.updateMany(
                    {
                        application: { $in: competingIds },
                        status: "pending"
                    },
                    {
                        $set: {
                            status: "rejected",
                            respondedBy: actorId,
                            respondedAt: new Date()
                        }
                    },
                    { session }
                );
            }


            result = {
                applicationId: application._id,
                jobId: job._id,
                customerId: job.customer,
                artisanId: application.artisan,
                amount,
                escrowReference,
                escrowId: escrow._id
            };
        });

        /*
         * The transaction has committed successfully.
         * Notifications are intentionally outside the transaction.
         */
        const recipientId =
            result.customerId.toString() === actorId.toString()
                ? result.artisanId
                : result.customerId;

        await notifySafely({
            user: recipientId,
            sender: actorId,
            type: "APPLICATION_ACCEPTED",
            title: "Application Accepted",
            message: "The application has been accepted and the agreed payment is secured in escrow.",
            job: result.jobId
        });

        return res.status(200).json({
            success: true,
            message: "Application accepted and payment secured in escrow.",
            data: {
                applicationId: result.applicationId,
                jobId: result.jobId,
                agreedPrice: result.amount,
                amount: result.amount,
                escrowReference: result.escrowReference
            }
        });

    } catch (error) {
        /*
         * A transaction commit can sometimes return an unknown result.
         * Reconciliation checks the actual persisted records before
         * deciding whether acceptance succeeded.
         */
        if (hasErrorLabel(error, "UnknownTransactionCommitResult")) {
            try {
                const actorId = getUserId(req);
                const applicationId = req.params.applicationId;

                const application = await Application.findById(
                    applicationId
                ).select("job");

                if (application) {
                    const job = await Job.findById(application.job)
                        .select("customer");

                    if (job) {
                        const reconciliation =
                            await reconcileApplicationAcceptance({
                                applicationId,
                                clientId: job.customer
                            });

                        if (reconciliation.status === "confirmed") {
                            return res.status(200).json({
                                success: true,
                                message: "Application accepted and payment secured in escrow.",
                                data: reconciliation
                            });
                        }
                    }
                }
            } catch (reconciliationError) {
                console.error(
                    "[Acceptance Reconciliation Error]",
                    reconciliationError
                );
            }

            return res.status(503).json({
                success: false,
                message: "The payment result is being verified. Please check the application payment status before retrying.",
                paymentStatus: "unknown"
            });
        }

        if (hasErrorLabel(error, "TransientTransactionError")) {
            return res.status(503).json({
                success: false,
                message: "The acceptance could not be completed because of a temporary transaction conflict. Please try again."
            });
        }

        if (isDuplicateKeyError(error)) {
            return res.status(409).json({
                success: false,
                message: "This job or application has already been processed."
            });
        }

        return sendError(
            res,
            error,
            "Unable to accept this application."
        );

    } finally {
        if (session) {
            await session.endSession();
        }
    }
};


/* =========================================================
   5. GET APPLICATION PAYMENT STATUS
   GET /api/applications/:applicationId/payment-status
========================================================= */

exports.getApplicationPaymentStatus = async (req, res) => {
    try {
        const customerId = getUserId(req);
        const { applicationId } = req.params;

        if (!isValidId(applicationId)) {
            throw createHttpError("Invalid application ID.", 400);
        }

        const application = await Application.findById(applicationId)
            .select("_id job");

        if (!application) {
            throw createHttpError("Application not found.", 404);
        }

        const job = await Job.findOne({
            _id: application.job,
            customer: customerId
        }).select("_id");

        if (!job) {
            throw createHttpError(
                "You do not have permission to view this payment status.",
                403
            );
        }

        const reconciliation =
            await reconcileApplicationAcceptance({
                applicationId,
                clientId: customerId
            });

        if (reconciliation.status === "confirmed") {
            return res.status(200).json({
                success: true,
                paymentStatus: "confirmed",
                data: reconciliation
            });
        }

        return res.status(200).json({
            success: true,
            paymentStatus: "unknown",
            message: "The payment records could not yet be fully confirmed."
        });

    } catch (error) {
        return sendError(
            res,
            error,
            "Unable to verify application payment status."
        );
    }
};


/* =========================================================
   6. REJECT AN APPLICATION
   PATCH /api/applications/:applicationId/reject
========================================================= */

exports.rejectApplication = async (req, res) => {
    let session;

    try {
        const customerId = getUserId(req);
        const { applicationId } = req.params;

        if (!isValidId(applicationId)) {
            throw createHttpError("Invalid application ID.", 400);
        }

        if (req.user.role !== "customer") {
            throw createHttpError(
                "Only the customer who posted the job can reject an application.",
                403
            );
        }

        session = await mongoose.startSession();

        let notificationData;

        await session.withTransaction(async () => {
            const application = await Application.findById(
                applicationId
            ).session(session);

            if (!application) {
                throw createHttpError("Application not found.", 404);
            }

            const job = await Job.findById(application.job).session(session);

            if (!job) {
                throw createHttpError("Associated job not found.", 404);
            }

            if (job.customer.toString() !== customerId.toString()) {
                throw createHttpError(
                    "You are not authorized to reject this application.",
                    403
                );
            }

            const rejectableStatuses = [
                "pending",
                "negotiating",
                "rice_agreed"
            ];

            if (!rejectableStatuses.includes(application.status)) {
                throw createHttpError(
                    "This application can no longer be rejected.",
                    409
                );
            }

            /*
             * An application with an escrow record must not be rejected
             * through this endpoint. It requires the appropriate financial
             * cancellation or refund workflow.
             */
            const existingEscrow = await Escrow.findOne({
                job: job._id
            }).session(session);

            if (existingEscrow) {
                throw createHttpError(
                    "This job already has an escrow record. Use the appropriate cancellation or refund process.",
                    409
                );
            }

            const rejection = await Application.updateOne(
                {
                    _id: application._id,
                    status: { $in: rejectableStatuses }
                },
                {
                    $set: {
                        status: "rejected"
                    }
                },
                { session }
            );

            if (rejection.modifiedCount !== 1) {
                throw createHttpError(
                    "This application has already been processed.",
                    409
                );
            }

            await Conversation.updateOne(
                {
                    application: application._id
                },
                {
                    $set: {
                        isClosed: true
                    }
                },
                { session }
            );

            await PriceOffer.updateMany(
                {
                    application: application._id,
                    status: "pending"
                },
                {
                    $set: {
                        status: "rejected",
                        respondedBy: customerId,
                        respondedAt: new Date()
                    }
                },
                { session }
            );

            notificationData = {
                user: application.artisan,
                sender: customerId,
                type: "APPLICATION_REJECTED",
                title: "Application Rejected",
                message: `Your application for "${job.title}" was rejected.`,
                job: job._id
            };
        });

        await notifySafely(notificationData);

        return res.status(200).json({
            success: true,
            message: "Application rejected successfully."
        });

    } catch (error) {
        return sendError(
            res,
            error,
            "Unable to reject this application."
        );

    } finally {
        if (session) {
            await session.endSession();
        }
    }
};


/* =========================================================
   7. SUBMIT A PRICE OFFER OR COUNTEROFFER
   POST /api/applications/:applicationId/offers
========================================================= */

exports.submitPriceOffer = async (req, res) => {
    try {
        const userId = getUserId(req);
        const { applicationId } = req.params;
        const { amount } = req.body;

        if (!isValidId(applicationId)) {
            throw createHttpError("Invalid application ID.", 400);
        }

        if (!["customer", "artisan"].includes(req.user.role)) {
            throw createHttpError(
                "You are not authorized to submit a price offer.",
                403
            );
        }

        if (
            typeof amount !== "number" ||
            !Number.isFinite(amount) ||
            amount < MINIMUM_OFFER_AMOUNT
        ) {
            throw createHttpError(
                "Offer amount must be a valid number of at least ₦5,000.",
                400
            );
        }

        const offer = await submitOffer({
            applicationId,
            userId,
            role: req.user.role,
            amount
        });

        return res.status(201).json({
            success: true,
            message: "Price offer submitted successfully.",
            data: offer
        });

    } catch (error) {
        return sendError(
            res,
            error,
            "Unable to submit the price offer."
        );
    }
};


/* =========================================================
   8. GET PRICE OFFER HISTORY
   GET /api/applications/:applicationId/offers
========================================================= */

exports.getPriceOffers = async (req, res) => {
    try {
        const userId = getUserId(req);
        const { applicationId } = req.params;

        if (!isValidId(applicationId)) {
            throw createHttpError("Invalid application ID.", 400);
        }

        const application = await Application.findById(applicationId)
            .select("_id artisan job");

        if (!application) {
            throw createHttpError("Application not found.", 404);
        }

        const job = await Job.findById(application.job)
            .select("_id customer");

        if (!job) {
            throw createHttpError("Associated job not found.", 404);
        }

        const isArtisan =
            application.artisan.toString() === userId.toString();

        const isCustomer =
            job.customer.toString() === userId.toString();

        if (!isArtisan && !isCustomer) {
            throw createHttpError(
                "You are not authorized to view this negotiation.",
                403
            );
        }

        const offers = await PriceOffer.find({
            application: application._id
        })
            .populate("proposedBy", "fullName role")
            .populate("respondedBy", "fullName role")
            .sort({ createdAt: 1 })
            .lean();

        return res.status(200).json({
            success: true,
            count: offers.length,
            data: offers
        });

    } catch (error) {
        return sendError(
            res,
            error,
            "Unable to retrieve price offer history."
        );
    }
};