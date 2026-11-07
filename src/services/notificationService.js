// src/services/notificationService.js
const Notification = require('../models/Notification');
const { sendPushNotification } = require('./pushNotificationService'); // The service you just wrote

/**
 * Core notification generator.
 * Creates the DB record and fires off a non-blocking push notification.
 */
const createNotification = async ({ user, sender, event, title, message, job }) => {
    try {
        // 1. FAST FAIL: Guard against undefined inputs from sloppy callers
        if (!user) throw new Error("Missing target user ID for notification.");

        // 2. SAVE TO INBOX
        const notification = await Notification.create({
            user,
            sender,
            event,
            title,
            message,
            job
        });

        // 3. FIRE AND FORGET PUSH NOTIFICATION
        // We do NOT await this. We let it run in the background so it doesn't
        // slow down the API response time for the user making the request.
        sendPushNotification({
            userId: user,
            title,
            body: message,
            data: {
                jobId: job ? job.toString() : "",
                event,
                notificationId: notification._id.toString()
            }
        }).catch(err => console.error(`[Background Push Failed]: ${err.message}`));

        return notification;
    } catch (error) {
        // 4. SWALLOW NON-CRITICAL ERRORS
        // We log the error, but we return null instead of throwing.
        // This ensures the main job completion flow doesn't crash if the notification DB fails.
        console.error(`[Notification DB Error]: ${error.message}`);
        return null;
    }
};

// Event Handlers
const notifyJobCompleted = async (job, artisanUser) => {
    return await createNotification({
        user: job.customer, // FIX: Matched the parameter name to the function signature
        sender: artisanUser._id,
        event: 'JOB_COMPLETED',
        title: 'Job Marked as Completed',
        message: `The artisan has marked the job "${job.title}" as completed. Please inspect and confirm.`,
        job: job._id,
    });
};

const notifyJobConfirmed = async (job, customerUser) => {
    return await createNotification({
        // FIX: Ensure you use the exact field from your Job schema.
        // Based on your Escrow script, this is usually 'assignedArtisan', not 'artisan'.
        user: job.assignedArtisan || job.artisan,
        sender: customerUser._id,
        event: 'JOB_CONFIRMED',
        title: 'Job Confirmed by Customer',
        message: `The customer confirmed completion for "${job.title}". Payment process can now proceed.`,
        job: job._id,
    });
};

module.exports = {
    createNotification,
    notifyJobCompleted,
    notifyJobConfirmed,
};