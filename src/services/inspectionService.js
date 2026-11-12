const Inspection = require("../models/Inspection");
const Application = require("../models/Application");
const Job = require("../models/Job");


exports.requestInspection = async ({
         applicationId,
         requesterId,
         location = "",
         notes = ""
    }) => {

    if (!requesterId) {
        throw new Error("Requester ID is required.");
    }
    // 1. Find the application.
    const application = await Application.findById(applicationId);

    if (!application) {
        throw new Error("Application not found.");
    }

    // 2. Find the job connected to the application.
    const job = await Job.findById(application.job);

    if (!job) {
        throw new Error("Job not found.");
    }

    // 3. Confirm that the requester belongs to this application.
    const isCustomer = job.customer.toString() === requesterId.toString();

    const isArtisan = application.artisan.toString() === requesterId.toString();


    if (!isCustomer && !isArtisan) {
        throw new Error("You are not authorized to request this inspection.");
    }

    // 4. The job must still be open.
    if (job.status !== "open") {
        throw new Error("Inspections can only be requested for open jobs.");
    }
    const allowedStatuses = [
        "pending",
        "negotiating",
        "price_agreed"
    ];

    if (!allowedStatuses.includes(application.status)) {
        throw new Error(
            "An inspection cannot be requested for this application."
        );
    }

    // 5. Check whether an active inspection already exists.
    const existingInspection = await Inspection.findOne({
        application: applicationId,
        status: {
            $in: ["requested", "accepted", "scheduled"]
        }
    });

    if (existingInspection) {
        throw new Error("An active inspection already exists for this application.");
    }

    // 6. Create the inspection request.
    let inspection;

    try {
        inspection = await Inspection.create({
            application: application._id,
            job: job._id,
            customer: job.customer,
            artisan: application.artisan,
            requestedBy: requesterId,
            location,
            notes
        });
    } catch (error) {
        // MongoDB duplicate-key error.
        if (
            error.code === 11000 &&
            error.keyPattern?.application
        ) {
            throw new Error(
                "An active inspection already exists for this application."
            );
        }

        throw error;
    }
    return inspection;
};

exports.respondToInspection = async ({
         inspectionId,
         responderId,
         response
    }) => {
    if (!inspectionId) {
        throw new Error("Inspection ID is required.");
    }

    if (!responderId) {
        throw new Error("Responder ID is required.");
    }

    if (!["accepted", "declined"].includes(response)) {
        throw new Error("Response must be either accepted or declined.");
    }
    const inspection = await Inspection.findById(inspectionId);

    if (!inspection) {
        throw new Error("Inspection not found.");
    }
    if (inspection.requestedBy.toString() === responderId.toString()) {
        throw new Error("You cannot respond to your own inspection request.");
    }
    const isCustomer =
        inspection.customer.toString() === responderId.toString();

    const isArtisan =
        inspection.artisan.toString() === responderId.toString();

    if (!isCustomer && !isArtisan) {
        throw new Error(
            "You are not authorized to respond to this inspection."
        );
    }
    if (inspection.status !== "requested") {
        throw new Error(
            "This inspection request has already been responded to or is no longer active."
        );
    }
    inspection.status = response;

    await inspection.save();

    return inspection;
};
exports.proposeInspectionDate = async ({
         inspectionId,
         proposerId,
         proposedDate
     }) => {

    if (!inspectionId) {
        throw new Error("Inspection ID is required.");
    }

    if (!proposerId) {
        throw new Error("Proposer ID is required.");
    }

    if (!proposedDate) {
        throw new Error("Proposed date is required.");
    }

    const inspectionDate = new Date(proposedDate);

    if (Number.isNaN(inspectionDate.getTime())) {
        throw new Error("Please provide a valid inspection date.");
    }

    if (inspectionDate <= new Date()) {
        throw new Error("Proposed inspection date must be in the future.");
    }

    const inspection = await Inspection.findById(inspectionId);

    if (!inspection) {
        throw new Error("Inspection not found.");
    }

    const isCustomer =
        inspection.customer.toString() === proposerId.toString();

    const isArtisan =
        inspection.artisan.toString() === proposerId.toString();

    if (!isCustomer && !isArtisan) {
        throw new Error("You are not authorized to propose an inspection date.");
    }

    if (inspection.status !== "accepted") {
        throw new Error("A date can only be proposed for an accepted inspection.");
    }
    if (inspection.dateProposalStatus === "pending") {
        throw new Error(
            "The current inspection date proposal is awaiting a response."
        );
    }

    const updatedInspection = await Inspection.findOneAndUpdate(
        {
            _id: inspectionId,
            status: "accepted",
            dateProposalStatus: { $ne: "pending" }
        },
        {
            $set: {
                proposedDate: inspectionDate,
                proposedBy: proposerId,
                dateProposalStatus: "pending"
            }
        },
        {
            new: true,
            runValidators: true
        }
    );

    if (!updatedInspection) {
        throw new Error(
            "A date proposal is already pending or the inspection is no longer available."
        );
    }

    return updatedInspection;};

exports.confirmInspectionDate = async ({
         inspectionId,
         confirmerId,
         response
    }) => {
    if (!inspectionId) {
        throw new Error("Inspection ID is required.");
    }

    if (!confirmerId) {
        throw new Error("Confirmer ID is required.");
    }

    if (!["accepted", "declined"].includes(response)) {
        throw new Error("Response must be either accepted or declined.");
    }

    const inspection = await Inspection.findById(inspectionId);

    if (!inspection) {
        throw new Error("Inspection not found.");
    }

    const isCustomer =
        inspection.customer.toString() === confirmerId.toString();

    const isArtisan =
        inspection.artisan.toString() === confirmerId.toString();

    if (!isCustomer && !isArtisan) {
        throw new Error(
            "You are not authorized to respond to this date proposal."
        );
    }

    if (
        inspection.proposedBy &&
        inspection.proposedBy.toString() === confirmerId.toString()
    ) {
        throw new Error(
            "You cannot respond to your own inspection date proposal."
        );
    }

    if (!inspection.proposedDate) {
        throw new Error("No proposed inspection date was found.");
    }

    if (response === "accepted" && inspection.proposedDate <= new Date()) {
        throw new Error(
            "The proposed inspection date has already passed."
        );
    }

    const updateFields = {
        dateProposalStatus: response
    };

    if (response === "accepted") {
        updateFields.scheduledDate = inspection.proposedDate;
        updateFields.status = "scheduled";
    }

    const updatedInspection = await Inspection.findOneAndUpdate(
        {
            _id: inspectionId,
            status: "accepted",
            dateProposalStatus: "pending",
            proposedBy: { $ne: confirmerId },
            proposedDate: inspection.proposedDate},
        {
            $set: updateFields
        },
        {
            new: true,
            runValidators: true
        }
    );

    if (!updatedInspection) {
        throw new Error(
            "This date proposal has already been responded to or is no longer available."
        );
    }

    return updatedInspection;
};
exports.cancelInspection = async ({
         inspectionId,
         cancellerId,
         reason = ""
    }) => {
    if (!inspectionId) {
        throw new Error("Inspection ID is required.");
    }

    if (!cancellerId) {
        throw new Error("Canceller ID is required.");
    }

    if (typeof reason !== "string") {
        throw new Error("Cancellation reason must be a string.");
    }

    const updatedInspection = await Inspection.findOneAndUpdate(
        {
            _id: inspectionId,
            status: {
                $in: ["requested", "accepted", "scheduled"]
            },
            $or: [
                { customer: cancellerId },
                { artisan: cancellerId }
            ]
        },
        {
            $set: {
                status: "cancelled",
                cancelledBy: cancellerId,
                cancelledAt: new Date(),
                cancellationReason: reason.trim()
            }
        },
        {
            new: true,
            runValidators: true
        }
    );

    if (!updatedInspection) {
        throw new Error(
            "Inspection not found, you are not authorized to cancel it, or it is no longer active."
        );
    }

    return updatedInspection;
};