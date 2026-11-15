
const mongoose = require("mongoose");

const Application = require("../models/Application");
const Job = require("../models/Job");
const ArtisanProfile = require("../models/ArtisanProfile");
const PriceOffer = require("../models/PriceOffer");
const Escrow = require("../models/Escrow");
const Transaction = require("../models/Transaction");

const reconcileApplicationAcceptance = async ({
         applicationId,
         clientId
    }) => {
    if (
        !mongoose.isValidObjectId(applicationId) ||
        !mongoose.isValidObjectId(clientId)
    ) {
        return {
            status: "unresolved",
            reason: "Invalid application or client ID format."
        };
    }

    try {
        // 1. Read the application.
        const application = await Application.findById(applicationId)
            .read("primary")
            .lean();

        if (!application) {
            return {
                status: "unresolved",
                reason: "Application not found."
            };
        }

        if (application.status !== "accepted") {
            return {
                status: "unresolved",
                reason: `Application status is ${application.status}.`
            };
        }

        // 2. The application must point to its accepted final offer.
        if (!application.currentOffer) {
            return {
                status: "unresolved",
                reason: "Application has no current price offer."
            };
        }

        const finalOffer = await PriceOffer.findOne({
            _id: application.currentOffer,
            application: application._id
        })
            .read("primary")
            .lean();

        if (!finalOffer) {
            return {
                status: "unresolved",
                reason: "Accepted price offer not found."
            };
        }

        if (finalOffer.status !== "accepted") {
            return {
                status: "unresolved",
                reason: `Price offer status is ${finalOffer.status}.`
            };
        }

        const toId = (value) => value?.toString();
        const money = (value) => Math.round(Number(value || 0));

        // The customer must always be the owner of the job.
        const job = await Job.findOne({
            _id: application.job,
            customer: clientId
        })
            .read("primary")
            .lean();

        if (!job) {
            return {
                status: "unresolved",
                reason: "Job not found or customer mismatch."
            };
        }

// Reconciliation must confirm artisan acceptance of a customer counteroffer.
        const proposerId = toId(finalOffer.proposedBy);
        const responderId = toId(finalOffer.respondedBy);
        const customerId = toId(job.customer);
        const artisanId = toId(application.artisan);

        const validCustomerAccept =
            proposerId === artisanId &&
            responderId === customerId;

        const validArtisanAccept =
            proposerId === customerId &&
            responderId === artisanId;

        if (!validCustomerAccept && !validArtisanAccept) {
            return {
                status: "unresolved",
                reason: "Final offer proposer and accepter are not valid opposing participants."
            };
        }

        const targetAmount = money(finalOffer.amount);

        if (!Number.isFinite(targetAmount) || targetAmount < 5000) {
            return {
                status: "unresolved",
                reason: "Accepted price offer amount is invalid."
            };
        }

        // 3. Read the job, artisan profile, and escrow.
        const [artisanProfile, escrow] = await Promise.all([
            ArtisanProfile.findOne({
                user: application.artisan
            })
                .read("primary")
                .lean(),

            Escrow.findOne({
                job: application.job
            })
                .read("primary")
                .lean()
        ]);

        if (!artisanProfile) {
            return {
                status: "unresolved",
                reason: "Assigned Artisan profile not found."
            };
        }

        if (!escrow) {
            return {
                status: "unresolved",
                reason: "Escrow record not found for this job."
            };
        }

        // 4. Verify the assignment and agreed price.
        if (job.status !== "assigned") {
            return {
                status: "unresolved",
                reason: `Job status is ${job.status}.`
            };
        }

        if (
            toId(job.assignedArtisan) !== toId(artisanProfile._id)
        ) {
            return {
                status: "unresolved",
                reason: "Job assignedArtisan mismatch."
            };
        }

        if (money(application.agreedPrice) !== targetAmount) {
            return {
                status: "unresolved",
                reason: "Application agreedPrice does not match accepted offer."
            };
        }

        if (money(job.agreedPrice) !== targetAmount) {
            return {
                status: "unresolved",
                reason: "Job agreedPrice does not match accepted offer."
            };
        }

        // 5. Verify escrow.
        if (toId(escrow.client) !== toId(clientId)) {
            return {
                status: "unresolved",
                reason: "Escrow client mismatch."
            };
        }

        if (toId(escrow.artisan) !== toId(application.artisan)) {
            return {
                status: "unresolved",
                reason: "Escrow artisan mismatch."
            };
        }

        if (money(escrow.amount) !== targetAmount) {
            return {
                status: "unresolved",
                reason: "Escrow amount does not match accepted offer."
            };
        }

        if (escrow.paymentStatus !== "paid") {
            return {
                status: "unresolved",
                reason: `Escrow payment status is ${escrow.paymentStatus}.`
            };
        }

        if (escrow.escrowStatus !== "HELD") {
            return {
                status: "unresolved",
                reason: `Escrow status is ${escrow.escrowStatus}.`
            };
        }

        // 6. Verify the financial transaction.
        const transaction = await Transaction.findOne({
            reference: escrow.reference
        })
            .read("primary")
            .lean();

        if (!transaction) {
            return {
                status: "unresolved",
                reason: "Transaction record missing for escrow reference."
            };
        }

        if (toId(transaction.user) !== toId(clientId)) {
            return {
                status: "unresolved",
                reason: "Transaction user mismatch."
            };
        }

        if (toId(transaction.job) !== toId(job._id)) {
            return {
                status: "unresolved",
                reason: "Transaction job mismatch."
            };
        }

        if (money(transaction.amount) !== targetAmount) {
            return {
                status: "unresolved",
                reason: "Transaction amount does not match accepted offer."
            };
        }

        if (transaction.type !== "job_payment_escrow") {
            return {
                status: "unresolved",
                reason: `Transaction type is ${transaction.type}.`
            };
        }

        if (transaction.status !== "successful") {
            return {
                status: "unresolved",
                reason: `Transaction status is ${transaction.status}.`
            };
        }

        return {
            status: "confirmed",
            applicationId: application._id,
            jobId: job._id,
            escrowReference: escrow.reference,
            amount: escrow.amount
        };

    } catch (error) {
        console.error("[Reconciliation Error]:", error);

        return {
            status: "error",
            reason: "Internal database or execution error."
        };
    }
};

module.exports = { reconcileApplicationAcceptance };
