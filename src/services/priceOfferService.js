
const mongoose = require("mongoose");

const Application = require("../models/Application");
const Job = require("../models/Job");
const Conversation = require("../models/Conversation");
const PriceOffer = require("../models/PriceOffer");
const Message = require("../models/Message");

const submitOffer = async ({
         applicationId,
         userId,
         role,
         amount
    }) => {
    if (
        !mongoose.isValidObjectId(applicationId) ||
        !mongoose.isValidObjectId(userId)
    ) {
        const error = new Error("Invalid application or user ID.");
        error.statusCode = 400;
        throw error;
    }

    if (
        typeof amount !== "number" ||
        !Number.isFinite(amount) ||
        amount < 5000
    ) {
        const error = new Error(
            "Offer amount must be a valid number of at least ₦5,000."
        );
        error.statusCode = 400;
        throw error;
    }

    if (!["customer", "artisan"].includes(role)) {
        const error = new Error("Unauthorized role.");
        error.statusCode = 403;
        throw error;
    }

    const session = await mongoose.startSession();

    let createdOffer;

    try {
        await session.withTransaction(async () => {
            const application = await Application.findById(applicationId)
                .session(session);

            if (!application) {
                const error = new Error("Application not found.");
                error.statusCode = 404;
                throw error;
            }

            const job = await Job.findById(application.job)
                .session(session);

            if (!job) {
                const error = new Error("Job not found.");
                error.statusCode = 404;
                throw error;
            }

            if (
                job.status !== "open" ||
                job.assignedArtisan != null
            ) {
                const error = new Error(
                    "Negotiation is unavailable because this job is no longer open."
                );
                error.statusCode = 409;
                throw error;
            }

            const isArtisan =
                application.artisan.toString() === userId.toString();

            const isCustomer =
                job.customer.toString() === userId.toString();

            if (
                (role === "artisan" && !isArtisan) ||
                (role === "customer" && !isCustomer) ||
                (!isArtisan && !isCustomer)
            ) {
                const error = new Error(
                    "You are not authorized to negotiate this application."
                );
                error.statusCode = 403;
                throw error;
            }

            if (
                !["pending", "negotiating"].includes(application.status)
            ) {
                const error = new Error(
                    "This application is no longer available for negotiation."
                );
                error.statusCode = 409;
                throw error;
            }

            const conversation = await Conversation.findOne({
                application: application._id,
                job: job._id,
                customer: job.customer,
                artisan: application.artisan,
                isClosed: false
            }).session(session);

            if (!conversation) {
                const error = new Error(
                    "An active conversation is required before making an offer."
                );
                error.statusCode = 404;
                throw error;
            }

            let previousOffer = null;

            if (application.currentOffer) {
                previousOffer = await PriceOffer.findOne({
                    _id: application.currentOffer,
                    application: application._id,
                    status: "pending"
                }).session(session);

                if (!previousOffer) {
                    const error = new Error(
                        "The current offer is no longer available."
                    );
                    error.statusCode = 409;
                    throw error;
                }

                if (
                    previousOffer.proposedBy.toString() === userId.toString()
                ) {
                    const error = new Error(
                        "Wait for the other participant to respond before making another offer."
                    );
                    error.statusCode = 409;
                    throw error;
                }

                const superseded = await PriceOffer.updateOne(
                    {
                        _id: previousOffer._id,
                        application: application._id,
                        status: "pending"
                    },
                    {
                        $set: {
                            status: "superseded"
                        }
                    },
                    { session }
                );

                if (superseded.modifiedCount !== 1) {
                    const error = new Error(
                        "The previous offer has already been responded to."
                    );
                    error.statusCode = 409;
                    throw error;
                }
            } else {
                if (application.status !== "pending" || !isArtisan) {
                    const error = new Error(
                        "The artisan must submit the initial offer."
                    );
                    error.statusCode = 400;
                    throw error;
                }
            }

            const [offer] = await PriceOffer.create(
                [{
                    application: application._id,
                    conversation: conversation._id,
                    proposedBy: userId,
                    amount,
                    status: "pending",
                    supersedes: previousOffer
                        ? previousOffer._id
                        : null
                }],
                { session }
            );

            if (!previousOffer) {
                application.proposedPrice = amount;
            }

            application.currentOffer = offer._id;
            application.status = "negotiating";

            await application.save({ session });

// Record the offer in the conversation as a structured message.
            const recipient = isArtisan
                ? job.customer
                : application.artisan;

            const [offerMessage] = await Message.create(
                [{
                    conversation: conversation._id,
                    job: job._id,
                    sender: userId,
                    recipient,
                    type: "price_offer",
                    text: `Price offer: ₦${amount.toLocaleString("en-NG")}`,
                    priceOffer: offer._id
                }],
                { session }
            );

// Update the conversation preview.
            conversation.lastMessage = offerMessage.text;
            conversation.lastMessageAt = offerMessage.createdAt;

            await conversation.save({ session });

            createdOffer = offer;
        });

        return createdOffer;

    } finally {
        await session.endSession();
    }
};

module.exports = {
    submitOffer
};
