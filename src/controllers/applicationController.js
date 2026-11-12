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
                    await Conversation.create(
                        [{
                            application: application._id,
                            job: job._id,
                            customer: job.customer,
                            artisan: artisanId
                        }],
                        { session }
                    );

                    customerId = job.customer;
                    createdJobId = job._id;
                });

                // 8. Transaction has committed. Send notification.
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

                if (error.code === 11000) {
                    return res.status(409).json({
                        success: false,
                        message: "You have already applied for this job"
                    });
                }

                return res.status(error.statusCode || 500).json({
                    success: false,
                    message: error.message || "Internal server error while applying for job."
                });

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
            .populate("artisan", "fullName email")
            .lean();

        return res.status(200).json({ success: true, count: applications.length, applications });

    } catch (error) {
        console.error(`[Get Applications Error - Job ${req.params?.jobId}]:`, error);
        return res.status(500).json({ success: false, message: "Internal server error while fetching applications." });
    }
};

exports.acceptApplication = async (req, res) => {
    let session;
    let stage = "initializing";

    // These values are used after the transaction commits.
    let application;
    let job;

    try {
        stage = "starting MongoDB session";
        session = await mongoose.startSession();

        const { applicationId } = req.params;
        const clientId = req.user.id;

        stage = "running transaction";

        await session.withTransaction(async () => {
            // 1. Find the pending application.
            stage = "reading application";

            application = await Application.findOne({
                _id: applicationId,
                status: "pending"
            }).session(session);

            if (!application) {
                const error = new Error(
                    "Application not found or no longer pending."
                );
                error.statusCode = 404;
                throw error;
            }

            // 2. Find or create the artisan profile.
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

            // 3. Assign the job only if it is still open
            // and belongs to this customer.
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
                        agreedPrice: application.proposedPrice,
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

            // 4. Make sure an escrow does not already exist.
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

            // 5. Deduct the customer's wallet balance.
            stage = "deducting customer wallet";

            const clientWallet = await Wallet.findOneAndUpdate(
                {
                    user: clientId,
                    balance: {
                        $gte: application.proposedPrice
                    }
                },
                {
                    $inc: {
                        balance: -application.proposedPrice
                    }
                },
                {
                    new: true,
                    session
                }
            );

            if (!clientWallet) {
                const error = new Error(
                    `Insufficient funds. Please fund your wallet with at least ${application.proposedPrice} NGN.`
                );
                error.statusCode = 400;
                throw error;
            }

            // 6. Increase the platform's escrow balance.
            stage = "updating platform wallet";

            await PlatformWallet.findOneAndUpdate(
                { key: "main" },
                {
                    $inc: {
                        escrowBalance: application.proposedPrice
                    }
                },
                {
                    upsert: true,
                    session
                }
            );

            // 7. Create the escrow record.
            stage = "creating escrow";

            const escrowRef = `ESC-${crypto.randomBytes(6)
                .toString("hex")
                .toUpperCase()}`;

            await Escrow.create([{
                job: job._id,
                client: clientId,
                artisan: application.artisan,
                amount: application.proposedPrice,
                reference: escrowRef,
                paymentStatus: "paid",
                escrowStatus: "HELD"
            }], { session });

            // 8. Create the financial transaction record.
            stage = "creating transaction record";

            await Transaction.create([{
                user: clientId,
                job: job._id,
                amount: application.proposedPrice,
                type: "job_payment_escrow",
                status: "successful",
                reference: escrowRef,
                description: `Escrow lock for job: ${job.title}`
            }], { session });

            // 9. Accept this application.
            stage = "accepting application";

            application.status = "accepted";
            await application.save({ session });

            // 10. Reject other pending applications for this job.
            stage = "rejecting competing applications";

            await Application.updateMany(
                {
                    job: job._id,
                    _id: { $ne: applicationId },
                    status: "pending"
                },
                {
                    $set: { status: "rejected" }
                },
                { session }
            );

            // Do not commit manually here.
            // withTransaction() manages commit and eligible retries.
        });

        // The transaction has successfully committed.
        stage = "sending notification";

        try {
            await createNotification({
                user: application.artisan,
                sender: clientId,
                type: "APPLICATION_ACCEPTED",
                title: "You Got the Job!",
                message: `Your application for '${job.title}' was accepted. The funds are locked in escrow. You can now start the job.`,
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
            message: "Application accepted and funds secured in escrow."
        });

    } catch (error) {
        const message = error.message ||
            "Internal server error during job assignment.";

        // A commit result can remain uncertain even after the
        // driver's commit retry attempts. Do not tell the client
        // that the payment definitely failed.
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
                    clientId: req.user.id
                });

                if (reconciliation.status === "confirmed") {
                    console.log("[Escrow payment confirmed through reconciliation]", {
                        applicationId: reconciliation.applicationId,
                        escrowReference: reconciliation.escrowReference
                    });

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

        // Expected business errors are not server failures.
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
