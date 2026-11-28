const Job = require('../models/Job');
const ArtisanProfile = require("../models/ArtisanProfile");
const Application = require("../models/Application"); // FIXED: Added missing import
const createNotification = require('../utils/notification');
const mongoose = require("mongoose");
const Wallet = require("../models/Wallet");
const PlatformWallet = require("../models/PlatformWallet");
const Transaction = require("../models/Transaction");
const Escrow = require("../models/Escrow");
const crypto = require("crypto"); // FIXED: Needed for reference generation
const redis = require("../config/redis");
const { uploadJobMedia, deleteJobMedia } = require("../services/jobMediaService");
const { releaseJobEscrow } = require("../services/escrowReleaseService");
const {getPublicArtisanSummaries} = require("../services/artisanProfileService");


exports.createJob = async (req, res) => {
    let uploadedMedia = [];

    try {
        const { title, description, category, budget, location } = req.body;
        const customerId = req.user.id;

        if (!title || !description || !category || !location) {
            return res.status(400).json({
                success: false,
                message: "Title, description, category, and location are required."
            });
        }

        const allowedCategories = [
            "electrician",
            "plumber",
            "carpenter",
            "mechanic",
            "welder",
            "painter",
            "cleaner"
        ];

        if (!allowedCategories.includes(category)) {
            return res.status(400).json({
                success: false,
                message: "Invalid job category."
            });
        }

        let customerBudget = null;

        if (budget !== undefined && budget !== null && budget !== "") {
            customerBudget = Number(budget);

            if (
                !Number.isFinite(customerBudget) ||
                customerBudget < 5000
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Budget must be a valid amount of at least ₦5,000."
                });
            }
        }

        if (req.files?.length) {
            uploadedMedia = await uploadJobMedia(req.files);
        }

        const job = await Job.create({
            customer: customerId,
            title,
            description,
            category,
            budget: customerBudget,
            location,
            media: uploadedMedia
        });

        return res.status(201).json({
            success: true,
            message: "Job created successfully.",
            job
        });

    } catch (error) {
        if (uploadedMedia.length) {
            try {
                await deleteJobMedia(uploadedMedia);
            } catch (cleanupError) {
                console.error("Failed to clean up uploaded job media:", cleanupError);
            }
        }

        console.error("Job creation error:", error);

        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.statusCode
                ? error.message
                : "Unable to create job. Please try again."
        });
    }
};

exports.startJob = async (req, res) => {
    try {
        const { jobId } = req.params;
        const artisanUserId = req.user.id; // FIXED: Standardized auth

        const job = await Job.findById(jobId);
        if (!job) return res.status(404).json({ success: false, message: "Job not found" });

        if (!job.assignedArtisan) {
            return res.status(400).json({ success: false, message: "No artisan has been assigned to this job" });
        }

        const artisanProfile = await ArtisanProfile.findOne({ user: artisanUserId });
        if (!artisanProfile) return res.status(404).json({ success: false, message: "Artisan profile not found" });

        if (job.assignedArtisan.toString() !== artisanProfile._id.toString()) {
            return res.status(403).json({ success: false, message: "You are not assigned to this job" });
        }

        if (job.status !== "assigned") {
            return res.status(400).json({ success: false, message: "Job cannot be started. Invalid status." });
        }

        job.status = "in_progress";
        await job.save();

        await createNotification({
            user: job.customer,
            sender: artisanUserId,
            type: "JOB_STARTED",
            title: "Job Started",
            message: "The artisan has started working on your job.",
            job: job._id
        });

        return res.status(200).json({ success: true, message: "Job started successfully", job });

    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

exports.completeJob = async (req, res) => {
    try {
        const { jobId } = req.params;
        const artisanUserId = req.user.id; // FIXED: Standardized auth

        if (!artisanUserId) return res.status(401).json({ success: false, message: "Unauthorized" });

        const job = await Job.findById(jobId);
        if (!job) return res.status(404).json({ success: false, message: "Job not found" });

        if (job.status !== "in_progress") {
            return res.status(400).json({ success: false, message: "Job must be in progress to complete it" });
        }

        const artisanProfile = await ArtisanProfile.findOne({ user: artisanUserId });
        if (!artisanProfile || job.assignedArtisan.toString() !== artisanProfile._id.toString()) {
            return res.status(403).json({ success: false, message: "Only the assigned artisan can mark this complete" });
        }

        job.status = "completed";
        await job.save();

        await createNotification({
            user: job.customer,
            sender: artisanUserId,
            type: "JOB_COMPLETED",
            title: "Job Completed by Artisan",
            message: "The artisan has marked the job as complete. Please review and confirm to release payment.",
            job: job._id
        });

        return res.status(200).json({ success: true, message: "Job marked as complete. Waiting for customer confirmation." });

    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};


exports.confirmJob = async (req, res) => {
    try {
        const { jobId } = req.params;
        const clientId = req.user?.id || req.user?._id;

        const result = await releaseJobEscrow({
            clientId,
            jobId
        });

        // Notify the artisan only after the financial transaction succeeds.
        await createNotification({
            user: result.artisanUserId,
            sender: clientId,
            type: "JOB_CONFIRMED",
            title: "Job Confirmed & Paid",
            message: `The client confirmed the job. ${result.artisanPayout} NGN has been credited to your wallet.`,
            job: result.jobId
        });

        return res.status(200).json({
            success: true,
            message: "Job confirmed and funds released to artisan",
            data: {
                totalEscrowReleased: result.escrowAmount,
                artisanReceived: result.artisanPayout,
                platformFee: result.platformFee
            }
        });

    } catch (error) {
        console.error("Confirm job error:", error);

        return res.status(400).json({
            success: false,
            message: error.message || "Failed to confirm job."
        });
    }
};



exports.getMyJobs = async (req, res) => {
    const userId = req.user.id;

    try {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
        const skip = (page - 1) * limit;

        let query = {};

        if (req.user.role === "customer") {
            query = { customer: userId };
        } else if (req.user.role === "artisan") {
            const artisanProfile = await ArtisanProfile.findOne({
                user: userId
            }).select("_id");

            if (!artisanProfile) {
                return res.status(404).json({
                    success: false,
                    message: "Artisan profile not found"
                });
            }

            query = { assignedArtisan: artisanProfile._id };
        } else {
            return res.status(403).json({
                success: false,
                message: "Access denied"
            });
        }

        const [totalItems, jobs] = await Promise.all([
            Job.countDocuments(query),
            Job.find(query)
                .select("-__v")
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean()
        ]);

        const jobIds = jobs.map((job) => job._id);

        let applications = [];

        if (jobIds.length > 0) {
            let applicationQuery = {
                job: { $in: jobIds }
            };

            // Artisans can only retrieve their own application.
            if (req.user.role === "artisan") {
                applicationQuery.artisan = userId;
            }

            applications = await Application.find(applicationQuery)
                .populate({
                    path: "artisan",
                    select: "fullName role"
                })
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
        }
// Add public-safe artisan reputation data to customer application cards.
        if (req.user.role === "customer" && applications.length > 0) {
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
        const applicationsByJob = new Map();

        for (const application of applications) {
            const jobId = application.job.toString();

            if (!applicationsByJob.has(jobId)) {
                applicationsByJob.set(jobId, []);
            }

            applicationsByJob.get(jobId).push(application);
        }

        const jobsWithNegotiations = jobs.map((job) => {
            const jobApplications =
                applicationsByJob.get(job._id.toString()) || [];

            if (req.user.role === "customer") {
                return {
                    ...job,
                    applications: jobApplications,
                    applicationsCount: jobApplications.length
                };
            }

            return {
                ...job,
                myApplication: jobApplications[0] || null
            };
        });

        return res.status(200).json({
            success: true,
            count: jobsWithNegotiations.length,
            pagination: {
                page,
                limit,
                totalItems,
                totalPages: Math.ceil(totalItems / limit)
            },
            source: "mongodb",
            jobs: jobsWithNegotiations
        });

    } catch (error) {
        console.error("Get my jobs error:", error);

        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};


exports.getAvailableJobs = async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
        const skip = (page - 1) * limit;

        const query = { status: "open" };

        const [totalItems, jobs] = await Promise.all([
            Job.countDocuments(query),
            Job.find(query)
                .select("-__v")
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean()
        ]);

        const jobIds = jobs.map((job) => job._id);

        // Only retrieve applications belonging to the logged-in artisan.
        const applications = jobIds.length
            ? await Application.find({
                job: { $in: jobIds },
                artisan: req.user.id
            })
                .populate({
                    path: "currentOffer",
                    select: "amount status proposedBy createdAt",
                    populate: {
                        path: "proposedBy",
                        select: "fullName role"
                    }
                })
                .lean()
            : [];

        const applicationByJob = new Map(
            applications.map((application) => [
                application.job.toString(),
                application
            ])
        );

        const jobsWithNegotiations = jobs.map((job) => ({
            ...job,
            myApplication:
                applicationByJob.get(job._id.toString()) || null
        }));

        return res.status(200).json({
            success: true,
            count: jobsWithNegotiations.length,
            pagination: {
                page,
                limit,
                totalItems,
                totalPages: Math.ceil(totalItems / limit)
            },
            source: "mongodb",
            jobs: jobsWithNegotiations
        });

    } catch (error) {
        console.error("Get available jobs error:", error);

        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

exports.rejectJob = async (req, res) => {
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
        const { jobId } = req.params;
        const artisanUserId = req.user.id;

        const artisanProfile = await ArtisanProfile.findOne({ user: artisanUserId }).session(session);
        if (!artisanProfile) throw new Error("Artisan profile not found.");

        const job = await Job.findOne({
            _id: jobId,
            assignedArtisan: artisanProfile._id,
            status: "assigned"
        }).session(session);

        if (!job) {
            throw Object.assign(
                new Error("Job cannot be rejected. It is either not assigned to you, already in progress, or completed."),
                { statusCode: 400 }
            );
        }

        const refundAmount = job.agreedPrice
        if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
            throw new Error("Invalid escrow refund amount.");
        }

        const escrow = await Escrow.findOne({
            job: job._id,
            escrowStatus: "HELD"
        }).session(session);

        if (!escrow) {
            throw new Error("Held escrow record not found for this job.");
        }

        job.status = "open";
        job.assignedArtisan = null;
        job.agreedPrice = null;
        await job.save({ session });

        const withdrawnApplication = await Application.findOneAndUpdate(
            {
                job: job._id,
                artisan: artisanUserId,
                status: "accepted"
            },
            {
                $set: { status: "withdrawn" }
            },
            {
                session,
                new: true
            }
        );

        if (!withdrawnApplication) {
            throw new Error("Accepted application not found for this artisan.");
        }

        const platformWallet = await PlatformWallet.findOneAndUpdate(
            { key: "main" },
            { $inc: { escrowBalance: -refundAmount } },
            { session, new: true }
        );

        if (!platformWallet || platformWallet.escrowBalance < 0) {
            throw new Error("Critical Error: Escrow balance invariant violated.");
        }

        const clientWallet = await Wallet.findOneAndUpdate(
            { user: job.customer },
            { $inc: { balance: refundAmount } },
            { session, new: true }
        );

        if (!clientWallet) {
            throw new Error("Client wallet not found for refund.");
        }

        escrow.escrowStatus = "REFUNDED";
        await escrow.save({ session });


        const refundRef = `REF-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
        await Transaction.create([{
            user: job.customer,
            job: job._id,
            amount: refundAmount,
            type: "escrow_refund",
            status: "successful",
            reference: refundRef,
            description: `Escrow refund: Artisan withdrew from job: ${job.title}`
        }], { session, ordered: true });

        await session.commitTransaction();

        await createNotification({
            user: job.customer,
            sender: artisanUserId,
            type: "JOB_REJECTED",
            title: "Artisan Withdrew",
            message: `The assigned artisan withdrew from '${job.title}'. Your escrowed funds of ${refundAmount} NGN have been fully refunded to your wallet.`,
            job: job._id
        });

        return res.status(200).json({
            success: true,
            message: "Job successfully rejected and funds refunded to the customer."
        });

    } catch (error) {
        if (session.inTransaction()) await session.abortTransaction();
        console.error(`[Job Rejection Error - Job ${req.params?.jobId}]:`, error);

        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.statusCode
                ? error.message
                : "Internal server error during job rejection. No funds were moved."
        });
    } finally {
        await session.endSession();
    }
};