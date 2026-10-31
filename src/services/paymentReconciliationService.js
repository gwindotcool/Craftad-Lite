
const Application = require("../models/Application");
const Job = require("../models/Job");
const ArtisanProfile = require("../models/ArtisanProfile");
const Escrow = require("../models/Escrow");
const Transaction = require("../models/Transaction");

const reconcileApplicationAcceptance = async ({
                                                  applicationId,
                                                  clientId
                                              }) => {
    // 1. Find the application, including applications already accepted.
    const application = await Application.findById(applicationId)
        .read("primary")
        .lean();

    if (!application) {
        return { status: "unresolved" };
    }

    // 2. Confirm that the application belongs to the expected job.
    const job = await Job.findOne({
        _id: application.job,
        customer: clientId
    })
        .read("primary")
        .lean();

    if (!job) {
        return { status: "unresolved" };
    }

    // 3. Find the artisan's profile.
    const artisanProfile = await ArtisanProfile.findOne({
        user: application.artisan
    })
        .read("primary")
        .lean();

    if (!artisanProfile) {
        return { status: "unresolved" };
    }

    // 4. Find the escrow record for this job.
    const escrow = await Escrow.findOne({
        job: job._id
    })
        .read("primary")
        .lean();

    if (!escrow) {
        return { status: "unresolved" };
    }

    // 5. Find the financial transaction using the escrow reference.
    const transaction = await Transaction.findOne({
        reference: escrow.reference
    })
        .read("primary")
        .lean();

    if (!transaction) {
        return { status: "unresolved" };
    }

    // 6. Verify that all records describe the same successful payment.
    const isConsistent =
        application.status === "accepted" &&
        job.status === "assigned" &&
        job.assignedArtisan?.toString() === artisanProfile._id.toString() &&
        escrow.client.toString() === clientId.toString() &&
        escrow.artisan.toString() === application.artisan.toString() &&
        escrow.amount === application.proposedPrice &&
        escrow.paymentStatus === "paid" &&
        escrow.escrowStatus === "HELD" &&
        transaction.user.toString() === clientId.toString() &&
        transaction.job.toString() === job._id.toString() &&
        transaction.amount === escrow.amount &&
        transaction.type === "job_payment_escrow" &&
        transaction.status === "successful";

    if (!isConsistent) {
        return { status: "unresolved" };
    }

    return {
        status: "confirmed",
        applicationId: application._id,
        jobId: job._id,
        escrowReference: escrow.reference,
        amount: escrow.amount
    };
};

module.exports = {
    reconcileApplicationAcceptance
};
