const Job = require("../models/Job");
const Application = require("../models/Application");
const mongoose = require("mongoose");
const ArtisanProfile = require("../models/ArtisanProfile");
const createNotification = require("../utils/notification");
const PlatformWallet = require("../models/PlatformWallet");
const Wallet = require("../models/Wallet");
const Transaction = require("../models/Transaction");
const Escrow = require("../models/Escrow");
const crypto = require("crypto");
const Conversation = require("../models/Conversation");
const { reconcileApplicationAcceptance } = require("../services/paymentReconciliationService");
const PriceOffer = require("../models/PriceOffer");
const {submitOffer} = require("../services/priceOfferService");


exports.applyForJob = async (req, res) => {
    let session;

    try {
        const { jobId } = req.params;
        const artisanId = req.user.id;

        if (!artisanId) {
            return res.status(401).json({
                success: false,
                message: "Unauthorized: Missing user ID"
            });
        }

        const { proposedPrice, message } = req.body;

        if (typeof message !== "string" || !message.trim()) {
            return res.status(400).json({
                success: false,
                message: "Please include a message with your application."
            });
        }

        // 1. Start MongoDB session
        session = await mongoose.startSession();

        let application;
        let customerId;
        let createdJobId;

        // 2. Start transaction
        await session.withTransaction(async () => {

                    // 3. Find the job inside the transaction
            const job = await Job.findById(jobId).session(session);

            if (!job) {
                const error = new Error("Job not found");
                error.statusCode = 404;
                throw error;
            }

            if (job.status !== "open" || job.assignedArtisan != null) {
                const error = new Error("Job not available");
                error.statusCode = 409;
                throw error;
            }

            // 4. Prevent customers from applying to their own jobs
            if (job.customer.toString() === artisanId.toString()) {
                const error = new Error("You cannot apply to your own job");
                error.statusCode = 400;
                throw error;
            }

            // 5. Check for an existing application
            const existingApplication = await Application.findOne({
                artisan: artisanId,
                job: jobId
            }).session(session);

            if (existingApplication) {
                const error = new Error("You have already applied for this job");
                error.statusCode = 409;
                throw error;
            }

            // 6. Atomically confirm job availability and increment revision
            const jobUpdate = await Job.updateOne(
                {
                    _id: jobId,
                    status: "open",
                            assignedArtisan: null
                },
                {
                    $inc: {
                        applicationRevision: 1
                    }
                    },
                { session }
            );

            if (jobUpdate.matchedCount !== 1) {
                const error = new Error("Job is no longer available");
                error.statusCode = 409;
                throw error;
            }
            // 7. Create application inside the transaction
            const createdApplications = await Application.create(
                [
                    {
                        artisan: artisanId,
                        job: job._id,
                        proposedPrice: null,
                        message
                    }
                    ],
                { session }
            );
            application = createdApplications[0];
                // Create a private conversation for this application.
                    await Conversation.create([{
                        application: application._id, job: job._id, customer: job.customer, artisan: artisanId
                    }], { session });customerId = job.customer;
            createdJobId = job._id;
        });
        // 8. Transaction has ommitted. Send notification.
        try {
            await createNotification({
                user: customerId,
                sender: artisanId,
                type: "JOB_APPLICATION",
                title: "New Job Application",
                message: "An artisan has applied for your job.",
                job: createdJobId
            });
        } catch (notificationError) {
            console.error("Application notification error:", notificationError);
        }
        return res.status(201).json({
            success: true,
            message: "Application created successfully",
            application
        });

    } catch (error) {
        console.error(
            `[Apply For Job Error - Artisan ${req.user?.id}]:`,
            error
        );

        if (error.code === 11000) {return res.status(409).json({
            success: false,
            message: "You have already applied for this job"
        });}return res.status(error.statusCode || 500).json({success: false, message: error.message || "Internal server error while applying for job."});

    } finally {
        if (session) {
                    await session.endSession();
        }
    }
};


exports.getJobApplications = async (req, res) => {
    try {
        const { jobId } = req.params;
        const clientId = req.user.id;

        if (!clientId) return res.status(401).json({ success: false, message: "Unauthorized: Missing user ID" });

        const job = await Job.findById(jobId);
        if (!job) return res.status(404).json({ success: false, message: "Job not found" });

        if (job.customer.toString() !== clientId.toString()) {
            return res.status(403).json({ success: false, message: "You are not allowed to view these applications" });
        }

        const applications = await Application.find({ job: jobId })
            .populate("artisan", "fullName email role")
            .populate({
                path: "currentOffer",
                select: "amount status proposedBy createdAt",
                populate: {
                    path: "proposedBy",
                    select: "fullName role"
                }
            })
            .lean();

        return res.status(200).json({ success: true, count: applications.length, applications });

    } catch (error) {
        console.error(`[Get Applications Error - Job ${req.params?.jobId}]:`, error);
        return res.status(500).json({ success: false, message: "Internal server error while fetching applications." });
    }
};


exports.getMyJobApplication = async (req, res) => {
    try {
        const { jobId } = req.params;
        const artisanId = req.user.id;

        if (!mongoose.Types.ObjectId.isValid(jobId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid job ID."
            });
        }

        const application = await Application.findOne({
            job: jobId,
            artisan: artisanId
        })
            .populate("artisan", "fullName role")
            .lean();

        return res.status(200).json({
            success: true,
            application
        });

    } catch (error) {
        console.error(`[Get My Application Error - Job ${req.params?.jobId}]:`, error);

        return res.status(500).json({
            success: false,
            message: "Could not retrieve your application."
        });
    }
};


exports.acceptApplication = async (req, res) => {
    let session;
    let stage = "initializing";

    let application;
    let job;
    let clientId;
    const actorId = req.user.id.toString();
    try {
        stage = "starting MongoDB session";
        session = await mongoose.startSession();

        const { applicationId } = req.params;

        stage = "running transaction";

        await session.withTransaction(async () => {
            // 1. Load the application being accepted.
            stage = "reading application";

            application = await Application.findOne({
                _id: applicationId,
                status: "negotiating"
            }).session(session);

            if (!application) {
                const error = new Error(
                    "Application not found or not available for acceptance."
                );
                error.statusCode = 404;
                throw error;
            }
            // 2. Load the job and identify the actual customer.
            stage = "validating acceptance participants";

            job = await Job.findById(application.job).session(session);

            if (!job) {
                const error = new Error("The job associated with this application was not found.");
                error.statusCode = 404;
                throw error;
            }

            clientId = job.customer.toString();

            const artisanId = application.artisan.toString();

            const isCustomer = actorId === clientId;
            const isArtisan = actorId === artisanId;

            if (!isCustomer && !isArtisan) {
                const error = new Error("You are not authorized to accept this application.");
                error.statusCode = 403;
                throw error;
            }

            // 2. Load the current pending offer.
            stage = "validating final price offer";

            if (!application.currentOffer) {
                const error = new Error(
                    "This application has no active price offer."
                );
                error.statusCode = 409;
                throw error;
            }

            const expectedProposerId = isCustomer
                ? application.artisan
                : job.customer;

            const finalOffer = await PriceOffer.findOne({
                _id: application.currentOffer,
                application: application._id,
                status: "pending",
                proposedBy: expectedProposerId
            }).session(session);

            if (!finalOffer) {
                const error = new Error(
                    "The current offer is no longer available for acceptance."
                );
                error.statusCode = 409;
                throw error;
            }

            const agreedPrice = finalOffer.amount;

            if (
                typeof agreedPrice !== "number" ||
                !Number.isFinite(agreedPrice) ||
                agreedPrice < 5000
            ) {
                const error = new Error("The final offer amount is invalid.");
                error.statusCode = 400;
                throw error;
            }

            // 3. Load or create the artisan profile.
            stage = "finding artisan profile";

            let artisanProfile = await ArtisanProfile.findOne({
                user: application.artisan
            }).session(session);

            if (!artisanProfile) {
                const created = await ArtisanProfile.create([{
                    user: application.artisan,
                    skills: ["general"],
                    yearsOfExperience: 0,
                    bio: "Profile created when the application was accepted.",
                    location: {
                        type: "Point",
                        coordinates: [3.3792, 6.5244]
                    }
                }], { session });

                artisanProfile = created[0];
            }

            // 4. Assign the job using the final agreed price.
            stage = "assigning job";

            job = await Job.findOneAndUpdate(
                {
                    _id: application.job,
                    customer: clientId,
                    status: "open",
                    assignedArtisan: null
                },
                {
                    $set: {
                        status: "assigned",
                        agreedPrice,
                        assignedArtisan: artisanProfile._id
                    }
                },
                {
                    new: true,
                    session
                }
            );

            if (!job) {
                const error = new Error(
                    "Job is no longer available or unauthorized."
                );
                error.statusCode = 400;
                throw error;
            }

            // 5. Prevent duplicate escrow records.
            stage = "checking existing escrow";

            const existingEscrow = await Escrow.findOne({
                job: job._id
            }).session(session);

            if (existingEscrow) {
                const error = new Error(
                    "An escrow record already exists for this job."
                );
                error.statusCode = 409;
                throw error;
            }

            // 6. Debit the customer using the final offer amount.
            stage = "deducting customer wallet";

            const clientWallet = await Wallet.findOneAndUpdate(
                {
                    user: clientId,
                    balance: { $gte: agreedPrice }
                },
                {
                    $inc: { balance: -agreedPrice }
                },
                {
                    new: true,
                    session
                }
            );

            if (!clientWallet) {
                const error = new Error(
                    `Insufficient funds. Please fund your wallet with at least ${agreedPrice} NGN.`
                );
                error.statusCode = 400;
                throw error;
            }

            // 7. Update the platform escrow balance.
            stage = "updating platform wallet";

            await PlatformWallet.findOneAndUpdate(
                { key: "main" },
                {
                    $inc: { escrowBalance: agreedPrice }
                },
                {
                    upsert: true,
                    session
                }
            );

            // 8. Create escrow using exactly the accepted offer amount.
            stage = "creating escrow";

            const escrowRef = `ESC-${crypto.randomBytes(6)
                .toString("hex")
                .toUpperCase()}`;

            await Escrow.create([{
                job: job._id,
                client: clientId,
                artisan: application.artisan,
                amount: agreedPrice,
                reference: escrowRef,
                paymentStatus: "paid",
                escrowStatus: "HELD"
            }], { session });

            // 9. Create the financial transaction.
            stage = "creating transaction record";

            await Transaction.create([{
                user: clientId,
                job: job._id,
                amount: agreedPrice,
                type: "job_payment_escrow",
                status: "successful",
                reference: escrowRef,
                description: `Escrow lock for job: ${job.title}`
            }], { session });

            // 10. Accept the offer and record who accepted it.
            stage = "accepting final price offer";

            const acceptedOffer = await PriceOffer.updateOne(
                {
                    _id: finalOffer._id,
                    application: application._id,
                    status: "pending"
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
                const error = new Error(
                    "The price offer has already been responded to."
                );
                error.statusCode = 409;
                throw error;
            }

            // 11. Update the application.
            stage = "accepting application";

            application.status = "accepted";
            application.agreedPrice = agreedPrice;

            await application.save({ session });

            // 12. Reject competing applications.
            stage = "rejecting competing applications";

            await Application.updateMany(
                {
                    job: job._id,
                    _id: { $ne: applicationId },
                    status: { $in: ["pending", "negotiating", "price_agreed"] }
                },
                {
                    $set: { status: "rejected" }
                },
                { session }
            );
        });

        // Transaction successfully committed.
        stage = "sending notification";

        try {
            const acceptedByCustomer = actorId === clientId;

            await createNotification({
                user: acceptedByCustomer
                    ? application.artisan
                    : clientId,
                sender: actorId,
                type: "APPLICATION_ACCEPTED",
                title: acceptedByCustomer
                    ? "You Got the Job!"
                    : "Your Counteroffer Was Accepted!",
                message: acceptedByCustomer
                    ? `Your application for '${job.title}' was accepted. The funds are locked in escrow. You can now start the job.`
                    : `The artisan accepted your counteroffer for '${job.title}'. The agreed amount has been secured in escrow.`,
                job: job._id
            });
        } catch (notificationError) {
            console.error(
                "[Application accepted, but notification failed]",
                notificationError.stack || notificationError
            );
        }

        return res.status(200).json({
            success: true,
            message: "Application accepted and funds secured in escrow.",
            data: {
                applicationId: application._id,
                jobId: job._id,
                agreedPrice: application.agreedPrice
            }
        });

    } catch (error) {
        const message = error.message ||
            "Internal server error during job assignment.";

        const unknownCommitResult =
            typeof error.hasErrorLabel === "function" &&
            error.hasErrorLabel("UnknownTransactionCommitResult");

        const transientTransactionError =
            typeof error.hasErrorLabel === "function" &&
            error.hasErrorLabel("TransientTransactionError");

        if (unknownCommitResult) {
            console.error("[Escrow commit outcome uncertain]", {
                stage,
                message
            });

            try {
                const reconciliation = await reconcileApplicationAcceptance({
                    applicationId: req.params.applicationId,
                    clientId
                });

                if (reconciliation.status === "confirmed") {
                    console.log(
                        "[Escrow payment confirmed through reconciliation]",
                        {
                            applicationId: reconciliation.applicationId,
                            escrowReference: reconciliation.escrowReference
                        }
                    );

                    return res.status(200).json({
                        success: true,
                        message: "Application accepted and payment secured in escrow.",
                        data: {
                            applicationId: reconciliation.applicationId,
                            jobId: reconciliation.jobId,
                            escrowReference: reconciliation.escrowReference,
                            amount: reconciliation.amount
                        }
                    });
                }
            } catch (reconciliationError) {
                console.error("[Payment reconciliation failed]", {
                    message: reconciliationError.message
                });
            }

            return res.status(503).json({
                success: false,
                paymentStatus: "unknown",
                message: "We could not confirm the payment outcome. Do not retry the acceptance yet. Please check the job and wallet status."
            });
        }

        if (transientTransactionError) {
            console.error("[Transaction retry limit reached]", {
                stage,
                message
            });

            return res.status(503).json({
                success: false,
                message: "The transaction could not be completed. Please check the job and wallet status before trying again."
            });
        }

        const statusCode = error.statusCode || 500;

        if (statusCode >= 500) {
            console.error("[Job Assignment Failed]", {
                stage,
                name: error.name,
                message,
                clientId: req.user?.id
            });
        }

        return res.status(statusCode).json({
            success: false,
            message
        });

    } finally {
        if (session) {
            await session.endSession();
        }
    }
};


exports.rejectApplication = async (req, res) => {
    try {
        const { applicationId } = req.params;
        const clientId = req.user.id;

        const application = await Application.findById(applicationId).populate("job");

        if (!application) {
            return res.status(404).json({ success: false, message: "Application not found." });
        }

        if (application.job.customer.toString() !== clientId.toString()) {
            return res.status(403).json({ success: false, message: "You do not have permission to reject this application." });
        }

        if (application.status !== "pending") {
            return res.status(400).json({ success: false, message: "Only pending applications can be rejected." });
        }

        application.status = "rejected";
        await application.save();

        await createNotification({
            user: application.artisan,
            sender: clientId,
            type: "APPLICATION_REJECTED",
            title: "Application Declined",
            message: `The client declined your application for '${application.job.title}'.`,
            job: application.job._id
        });

        return res.status(200).json({
            success: true,
            message: "Application successfully rejected."
        });

    } catch (error) {
        console.error(`[Reject Application Error - App ${req.params?.applicationId}]:`, error);
        return res.status(500).json({
            success: false,
            message: "Internal server error while rejecting the application."
        });
    }
};
exports.getApplicationPaymentStatus = async (req, res) => {
    try {
        const { applicationId } = req.params;
        const clientId = req.user.id;

        // 1. Validate the application ID.
        if (!mongoose.Types.ObjectId.isValid(applicationId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid application ID."
            });
        }

        // 2. Confirm that the application exists.
        const application = await Application.findById(applicationId)
            .select("job");

        if (!application) {
            return res.status(404).json({
                success: false,
                message: "Application not found."
            });
        }

        // 3. Confirm that this customer owns the job.
        const job = await Job.findOne({
            _id: application.job,
            customer: clientId
        }).select("_id");

        if (!job) {
            return res.status(403).json({
                success: false,
                message: "You do not have permission to view this payment status."
            });
        }

        // 4. Check the actual payment records.
        const reconciliation = await reconcileApplicationAcceptance({
            applicationId,
            clientId
        });

        // 5. Return the verified payment status.
        if (reconciliation.status === "confirmed") {
            return res.status(200).json({
                success: true,
                paymentStatus: "confirmed",
                message: "Payment is confirmed and recorded in escrow.",
                data: {
                    applicationId: reconciliation.applicationId,
                    jobId: reconciliation.jobId,
                    escrowReference: reconciliation.escrowReference,
                    amount: reconciliation.amount
                }
            });
        }

        return res.status(200).json({
            success: true,
            paymentStatus: "unknown",
            message: "We could not currently verify the payment records. Please try checking again later."
        });

    } catch (error) {
        console.error("[Application Payment Status Error]", {
            applicationId: req.params?.applicationId,
            message: error.message
        });

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve payment status at this time."
        });
    }
};

exports.submitPriceOffer = async (req, res) => {
    try {
        const { applicationId } = req.params;
        const { amount } = req.body;

        const offer = await submitOffer({
            applicationId,
            userId: req.user.id,
            role: req.user.role,
            amount
        });

        return res.status(201).json({
            success: true,
            message: "Price offer submitted successfully.",
            data: offer
        });

    } catch (error) {
        console.error("Submit price offer error:", error);

        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.statusCode
                ? error.message
                : "Failed to submit price offer."
        });
    }
};


exports.getPriceOffers = async (req, res) => {
    try {
        const { applicationId } = req.params;
        const userId = req.user.id;

        if (!mongoose.isValidObjectId(applicationId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid application ID."
            });
        }

        const application = await Application.findById(applicationId);

        if (!application) {
            return res.status(404).json({
                success: false,
                message: "Application not found."
            });
        }

        const job = await Job.findById(application.job);

        const isArtisan =
            application.artisan.toString() === userId.toString();

        const isCustomer =
            job && job.customer.toString() === userId.toString();

        if (!isArtisan && !isCustomer) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to view these offers."
            });
        }

        const offers = await PriceOffer.find({
            application: application._id
        })
            .populate("proposedBy", "fullName role")
            .sort({ createdAt: 1 });

        return res.status(200).json({
            success: true,
            count: offers.length,
            data: offers
        });

    } catch (error) {
        console.error("Get price offers error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to retrieve price offers."
        });
    }
};
