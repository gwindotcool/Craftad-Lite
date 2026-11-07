const admin = require("../config/firebase");
const User = require("../models/User");

// Firebase architectural limit for multicast messages
const FCM_CHUNK_SIZE = 500;

const sendPushNotification = async ({ userId, title, body, data = {} }) => {
    // 1. FAST FAIL: Don't hit the DB if the inputs are trash
    if (!userId || !title || !body) {
        throw new Error("Missing required fields: userId, title, or body.");
    }

    try {
        const user = await User.findById(userId).select("fcmTokens").lean();

        if (!user || !user.fcmTokens || user.fcmTokens.length === 0) {
            console.log(`[Push] Skipped: No FCM tokens for user ${userId}`);
            return { success: false, reason: "NO_TOKENS" };
        }

        // 2. PAYLOAD SANITIZATION: Firebase 'data' strictly requires strings
        const sanitizedData = {};
        for (const [key, value] of Object.entries(data)) {
            sanitizedData[key] = String(value);
        }
        sanitizedData.click_action = "FLUTTER_NOTIFICATION_CLICK";

        const failedTokens = [];
        let successCount = 0;

        // 3. CHUNKING: Protect against the 500-token Firebase limit
        for (let i = 0; i < user.fcmTokens.length; i += FCM_CHUNK_SIZE) {
            const tokenChunk = user.fcmTokens.slice(i, i + FCM_CHUNK_SIZE);

            const message = {
                notification: { title, body },
                data: sanitizedData,
                tokens: tokenChunk,
            };

            const response = await admin.messaging().sendEachForMulticast(message);
            successCount += response.successCount;

            // Extract stale tokens from this specific chunk
            if (response.failureCount > 0) {
                response.responses.forEach((resp, idx) => {
                    if (!resp.success) {
                        const errorCode = resp.error?.code;
                        if (
                            errorCode === "messaging/invalid-registration-token" ||
                            errorCode === "messaging/registration-token-not-registered"
                        ) {
                            failedTokens.push(tokenChunk[idx]);
                        }
                    }
                });
            }
        }

        // 4. CLEANUP: Use updateOne instead of findByIdAndUpdate for better performance
        if (failedTokens.length > 0) {
            await User.updateOne(
                { _id: userId },
                { $pull: { fcmTokens: { $in: failedTokens } } }
            );
            console.log(`[Push] Removed ${failedTokens.length} stale tokens for user ${userId}`);
        }

        return {
            success: true,
            delivered: successCount,
            removedStale: failedTokens.length
        };

    } catch (error) {
        // 5. BUBBLE UP: Let the caller decide how to handle a fatal delivery failure
        console.error(`[Push] FATAL ERROR for user ${userId}:`, error.message);
        throw error;
    }
};

module.exports = { sendPushNotification };