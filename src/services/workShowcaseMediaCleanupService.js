const crypto = require("crypto");

const WorkShowcaseMediaCleanup = require(
    "../models/WorkShowcaseMediaCleanup"
);

const DEFAULT_BATCH_SIZE = 25;
const DEFAULT_LEASE_MS = 2 * 60 * 1000;
const MAX_BACKOFF_MS = 6 * 60 * 60 * 1000;

const calculateRetryDelay = (attempts) => {
    const delay = 60 * 1000 * Math.pow(2, Math.max(0, attempts - 1));

    return Math.min(delay, MAX_BACKOFF_MS);
};

const enqueueFailedMediaCleanup = async (publicIds) => {
    const uniquePublicIds = [
        ...new Set(
            (publicIds || []).filter(
                (publicId) =>
                    typeof publicId === "string" &&
                    publicId.trim().length > 0
            )
        )
    ];

    if (uniquePublicIds.length === 0) {
        return [];
    }

    const records = [];

    for (const publicId of uniquePublicIds) {
        try {
            const record = await WorkShowcaseMediaCleanup.findOneAndUpdate(
                { publicId },
                {
                    $setOnInsert: {
                        publicId,
                        resourceType: "image",
                        status: "pending",
                        attempts: 0,
                        nextAttemptAt: new Date()
                    }
                },
                {
                    upsert: true,
                    new: true,
                    setDefaultsOnInsert: true
                }
            );

            records.push(record);
        } catch (error) {
            // A duplicate-key race means another request created
            // the same cleanup record concurrently.
            if (error.code === 11000) {
                const existing = await WorkShowcaseMediaCleanup.findOne({
                    publicId
                });

                if (existing) {
                    records.push(existing);
                    continue;
                }
            }

            throw error;
        }
    }

    return records;
};

const claimNextCleanupTask = async ({
    now = new Date(),
    leaseMs = DEFAULT_LEASE_MS
} = {}) => {
    const lockToken = crypto.randomUUID();

    return WorkShowcaseMediaCleanup.findOneAndUpdate(
        {
            $or: [
                {
                    status: "pending",
                    nextAttemptAt: { $lte: now }
                },
                {
                    status: "processing",
                    lockExpiresAt: { $lte: now }
                }
            ]
        },
        {
            $set: {
                status: "processing",
                lockToken,
                lockExpiresAt: new Date(now.getTime() + leaseMs)
            }
        },
        {
            new: true,
            sort: {
                nextAttemptAt: 1,
                createdAt: 1
            }
        }
    );
};

const markCleanupCompleted = async ({
    taskId,
    lockToken,
    now = new Date()
}) => {
    return WorkShowcaseMediaCleanup.findOneAndUpdate(
        {
            _id: taskId,
            status: "processing",
            lockToken
        },
        {
            $set: {
                status: "completed",
                completedAt: now,
                lastError: null,
                lockExpiresAt: null,
                lockToken: null
            }
        },
        {
            new: true
        }
    );
};

const scheduleCleanupRetry = async ({
    taskId,
    lockToken,
    attempts,
    error,
    now = new Date()
}) => {
    const nextAttemptAt = new Date(
        now.getTime() + calculateRetryDelay(attempts)
    );

    return WorkShowcaseMediaCleanup.findOneAndUpdate(
        {
            _id: taskId,
            status: "processing",
            lockToken
        },
        {
            $set: {
                status: "pending",
                attempts,
                nextAttemptAt,
                lastError: String(error?.message || error).slice(0, 2000),
                lockExpiresAt: null,
                lockToken: null
            }
        },
        {
            new: true
        }
    );
};

const processCleanupTask = async ({
    task,
    deleteMedia,
    now = new Date()
}) => {
    const lockToken = task.lockToken;

    try {
        await deleteMedia([
            {
                publicId: task.publicId
            }
        ]);

        const completed = await markCleanupCompleted({
            taskId: task._id,
            lockToken,
            now
        });

        return {
            outcome: completed ? "completed" : "lease_lost",
            publicId: task.publicId
        };
    } catch (error) {
        const attempts = task.attempts + 1;

        const updated = await scheduleCleanupRetry({
            taskId: task._id,
            lockToken,
            attempts,
            error,
            now
        });

        console.error(
            `Showcase media cleanup failed for ${task.publicId}.`,
            error.message
        );

        return {
            outcome: updated ? "retry_scheduled" : "lease_lost",
            publicId: task.publicId,
            attempts: updated ? updated.attempts : attempts
        };
    }
};

const processDueCleanupTasks = async ({
    deleteMedia,
    batchSize = DEFAULT_BATCH_SIZE,
    leaseMs = DEFAULT_LEASE_MS
}) => {
    if (typeof deleteMedia !== "function") {
        throw new Error("A media deletion function is required.");
    }

    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) {
        throw new Error("Cleanup batch size must be between 1 and 100.");
    }

    const results = [];

    for (let index = 0; index < batchSize; index += 1) {
        const task = await claimNextCleanupTask({ leaseMs });

        if (!task) {
            break;
        }

        const result = await processCleanupTask({
            task,
            deleteMedia
        });

        results.push(result);
    }

    return {
        processed: results.length,
        completed: results.filter(
            (result) => result.outcome === "completed"
        ).length,
        retriesScheduled: results.filter(
            (result) => result.outcome === "retry_scheduled"
        ).length,
        leaseLost: results.filter(
            (result) => result.outcome === "lease_lost"
        ).length,
        results
    };
};

module.exports = {
    calculateRetryDelay,
    enqueueFailedMediaCleanup,
    claimNextCleanupTask,
    markCleanupCompleted,
    scheduleCleanupRetry,
    processCleanupTask,
    processDueCleanupTasks
};
