const inspectionService = require("../services/inspectionService");

// Request an inspection
exports.requestInspection = async (req, res) => {
    try {
        const inspection = await inspectionService.requestInspection({
            applicationId: req.params.applicationId,
            requesterId: req.user.id,
            location: req.body.location,
            notes: req.body.notes
        });

        return res.status(201).json({
            success: true,
            message: "Inspection requested successfully.",
            data: inspection
        });
    } catch (error) {
        return res.status(400).json({
            success: false,
            message: error.message
        });
    }
};

// Accept or decline an inspection request
exports.respondToInspection = async (req, res) => {
    try {
        const inspection = await inspectionService.respondToInspection({
            inspectionId: req.params.inspectionId,
            responderId: req.user.id,
            response: req.body.response
        });

        return res.status(200).json({
            success: true,
            message: `Inspection request ${req.body.response} successfully.`,
            data: inspection
        });
    } catch (error) {
        return res.status(400).json({
            success: false,
            message: error.message
        });
    }
};

// Propose an inspection date
exports.proposeInspectionDate = async (req, res) => {
    try {
        const inspection = await inspectionService.proposeInspectionDate({
            inspectionId: req.params.inspectionId,
            proposerId: req.user.id,
            proposedDate: req.body.proposedDate
        });

        return res.status(200).json({
            success: true,
            message: "Inspection date proposed successfully.",
            data: inspection
        });
    } catch (error) {
        return res.status(400).json({
            success: false,
            message: error.message
        });
    }
};

// Accept or decline a proposed inspection date
exports.confirmInspectionDate = async (req, res) => {
    try {
        const inspection = await inspectionService.confirmInspectionDate({
            inspectionId: req.params.inspectionId,
            confirmerId: req.user.id,
            response: req.body.response
        });

        return res.status(200).json({
            success: true,
            message: `Inspection date ${req.body.response} successfully.`,
            data: inspection
        });
    } catch (error) {
        return res.status(400).json({
            success: false,
            message: error.message
        });
    }
};

// Cancel an active inspection
exports.cancelInspection = async (req, res) => {
    try {
        const inspection = await inspectionService.cancelInspection({
            inspectionId: req.params.inspectionId,
            cancellerId: req.user.id,
            reason: req.body.reason
        });

        return res.status(200).json({
            success: true,
            message: "Inspection cancelled successfully.",
            data: inspection
        });
    } catch (error) {
        return res.status(400).json({
            success: false,
            message: error.message
        });
    }
};
