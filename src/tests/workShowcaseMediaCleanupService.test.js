require("./setup");

const WorkShowcaseMediaCleanup = require(
    "../models/WorkShowcaseMediaCleanup"
);

const {
    calculateRetryDelay,
    enqueueFailedMediaCleanup,
    claimNextCleanupTask,
    markCleanupCompleted,
    scheduleCleanupRetry,
    processCleanupTask,
    processDueCleanupTasks
} = require("../services/workShowcaseMediaCleanupService");

describe("Work Showcase Media Cleanup Service", () => {
    const now = new Date("2026-11-30T12:00:00.000Z");

    describe("calculateRetryDelay", () => {
        it("uses exponential retry delays capped at six hours", () => {
            expect(calculateRetryDelay(1)).toBe(60 * 1000);
            expect(calculateRetryDelay(2)).toBe(2 * 60 * 1000);
            expect(calculateRetryDelay(3)).toBe(4 * 60 * 1000);
            expect(calculateRetryDelay(4)).toBe(8 * 60 * 1000);
            expect(calculateRetryDelay(10)).toBe(6 * 60 * 60 * 1000);
            expect(calculateRetryDelay(20)).toBe(6 * 60 * 60 * 1000);
        });
    });

    describe("enqueueFailedMediaCleanup", () => {
        it("creates one pending cleanup record per unique public ID", async () => {
            const records = await enqueueFailedMediaCleanup([
                "image-one",
                "image-two",
                "image-one",
                "",
                null
            ]);

            expect(records).toHaveLength(2);

            expect(
                await WorkShowcaseMediaCleanup.countDocuments({})
            ).toBe(2);

            const first = await WorkShowcaseMediaCleanup.findOne({
                publicId: "image-one"
            });

            expect(first).toMatchObject({
                publicId: "image-one",
                resourceType: "image",
                status: "pending",
                attempts: 0,
                lockToken: null,
                lockExpiresAt: null
            });

            expect(first.nextAttemptAt).toBeInstanceOf(Date);
        });

        it("does not create duplicate records when the same cleanup is enqueued again", async () => {
            await enqueueFailedMediaCleanup(["image-one"]);
            await enqueueFailedMediaCleanup(["image-one"]);

            expect(
                await WorkShowcaseMediaCleanup.countDocuments({
                    publicId: "image-one"
                })
            ).toBe(1);
        });

        it("returns an empty array when no valid public IDs are supplied", async () => {
            await expect(
                enqueueFailedMediaCleanup(["", null, undefined])
            ).resolves.toEqual([]);

            expect(
                await WorkShowcaseMediaCleanup.countDocuments({})
            ).toBe(0);
        });
    });

    describe("claimNextCleanupTask", () => {
        it("claims a due pending task and assigns a lease token", async () => {
            await WorkShowcaseMediaCleanup.create({
                publicId: "due-image",
                status: "pending",
                nextAttemptAt: new Date(now.getTime() - 1000)
            });

            const task = await claimNextCleanupTask({
                now,
                leaseMs: 30_000
            });

            expect(task).not.toBeNull();
            expect(task.publicId).toBe("due-image");
            expect(task.status).toBe("processing");
            expect(task.lockToken).toEqual(expect.any(String));
            expect(task.lockExpiresAt).toEqual(
                new Date(now.getTime() + 30_000)
            );
        });

        it("does not claim a pending task before its retry time", async () => {
            await WorkShowcaseMediaCleanup.create({
                publicId: "future-image",
                status: "pending",
                nextAttemptAt: new Date(now.getTime() + 60_000)
            });

            const task = await claimNextCleanupTask({ now });

            expect(task).toBeNull();
        });

        it("does not claim a processing task while its lease is active", async () => {
            await WorkShowcaseMediaCleanup.create({
                publicId: "locked-image",
                status: "processing",
                lockToken: "active-worker-token",
                lockExpiresAt: new Date(now.getTime() + 60_000)
            });

            const task = await claimNextCleanupTask({ now });

            expect(task).toBeNull();
        });

        it("reclaims a processing task after its lease expires", async () => {
            await WorkShowcaseMediaCleanup.create({
                publicId: "abandoned-image",
                status: "processing",
                lockToken: "dead-worker-token",
                lockExpiresAt: new Date(now.getTime() - 1000)
            });

            const task = await claimNextCleanupTask({
                now,
                leaseMs: 30_000
            });

            expect(task).not.toBeNull();
            expect(task.publicId).toBe("abandoned-image");
            expect(task.status).toBe("processing");
            expect(task.lockToken).not.toBe("dead-worker-token");
            expect(task.lockExpiresAt).toEqual(
                new Date(now.getTime() + 30_000)
            );
        });

        it("does not allow two workers to claim the same task concurrently", async () => {
            await WorkShowcaseMediaCleanup.create({
                publicId: "concurrent-image",
                status: "pending",
                nextAttemptAt: new Date(now.getTime() - 1000)
            });

            const [workerOne, workerTwo] = await Promise.all([
                claimNextCleanupTask({ now }),
                claimNextCleanupTask({ now })
            ]);

            const successfulClaims = [workerOne, workerTwo].filter(Boolean);

            expect(successfulClaims).toHaveLength(1);
            expect(successfulClaims[0].publicId).toBe(
                "concurrent-image"
            );

            expect(
                await WorkShowcaseMediaCleanup.countDocuments({
                    publicId: "concurrent-image",
                    status: "processing"
                })
            ).toBe(1);
        });
    });

    describe("markCleanupCompleted", () => {
        it("marks a task completed when the worker owns its lease", async () => {
            await WorkShowcaseMediaCleanup.create({
                publicId: "completed-image",
                status: "pending",
                nextAttemptAt: new Date(now.getTime() - 1000)
            });

            const task = await claimNextCleanupTask({ now });

            const completed = await markCleanupCompleted({
                taskId: task._id,
                lockToken: task.lockToken,
                now
            });

            expect(completed.status).toBe("completed");
            expect(completed.completedAt).toEqual(now);
            expect(completed.lockToken).toBeNull();
            expect(completed.lockExpiresAt).toBeNull();
            expect(completed.lastError).toBeNull();
        });

        it("rejects completion from a worker that no longer owns the lease", async () => {
            await WorkShowcaseMediaCleanup.create({
                publicId: "stale-worker-image",
                status: "processing",
                lockToken: "current-worker-token",
                lockExpiresAt: new Date(now.getTime() + 60_000)
            });

            const task = await WorkShowcaseMediaCleanup.findOne({
                publicId: "stale-worker-image"
            });

            const result = await markCleanupCompleted({
                taskId: task._id,
                lockToken: "stale-worker-token",
                now
            });

            expect(result).toBeNull();

            const unchanged = await WorkShowcaseMediaCleanup.findById(
                task._id
            );

            expect(unchanged.status).toBe("processing");
            expect(unchanged.lockToken).toBe("current-worker-token");
        });
    });

    describe("scheduleCleanupRetry", () => {
        it("schedules the next attempt using exponential backoff", async () => {
            const task = await WorkShowcaseMediaCleanup.create({
                publicId: "retry-image",
                status: "processing",
                lockToken: "retry-worker-token",
                lockExpiresAt: new Date(now.getTime() + 60_000)
            });

            const updated = await scheduleCleanupRetry({
                taskId: task._id,
                lockToken: "retry-worker-token",
                attempts: 2,
                error: new Error("Cloudinary temporarily unavailable"),
                now
            });

            expect(updated.status).toBe("pending");
            expect(updated.attempts).toBe(2);
            expect(updated.nextAttemptAt).toEqual(
                new Date(now.getTime() + 2 * 60 * 1000)
            );
            expect(updated.lastError).toBe(
                "Cloudinary temporarily unavailable"
            );
            expect(updated.lockToken).toBeNull();
            expect(updated.lockExpiresAt).toBeNull();
        });

        it("does not update a task using a stale lease token", async () => {
            const task = await WorkShowcaseMediaCleanup.create({
                publicId: "stale-retry-image",
                status: "processing",
                lockToken: "current-token",
                lockExpiresAt: new Date(now.getTime() + 60_000)
            });

            const result = await scheduleCleanupRetry({
                taskId: task._id,
                lockToken: "old-token",
                attempts: 1,
                error: new Error("Old worker failure"),
                now
            });

            expect(result).toBeNull();

            const unchanged = await WorkShowcaseMediaCleanup.findById(
                task._id
            );

            expect(unchanged.status).toBe("processing");
            expect(unchanged.lockToken).toBe("current-token");
            expect(unchanged.attempts).toBe(0);
        });
    });

    describe("processCleanupTask", () => {
        it("deletes media and marks the task completed", async () => {
            await WorkShowcaseMediaCleanup.create({
                publicId: "process-success-image",
                status: "pending",
                nextAttemptAt: new Date(now.getTime() - 1000)
            });

            const task = await claimNextCleanupTask({ now });
            const deleteMedia = jest.fn().mockResolvedValue(undefined);

            const result = await processCleanupTask({
                task,
                deleteMedia,
                now
            });

            expect(deleteMedia).toHaveBeenCalledWith([
                { publicId: "process-success-image" }
            ]);

            expect(result).toEqual({
                outcome: "completed",
                publicId: "process-success-image"
            });

            const saved = await WorkShowcaseMediaCleanup.findById(
                task._id
            );

            expect(saved.status).toBe("completed");
        });

        it("schedules a retry when Cloudinary deletion fails", async () => {
            await WorkShowcaseMediaCleanup.create({
                publicId: "process-failure-image",
                status: "pending",
                nextAttemptAt: new Date(now.getTime() - 1000)
            });

            const task = await claimNextCleanupTask({ now });
            const deleteMedia = jest.fn().mockRejectedValue(
                new Error("Cloudinary deletion failed")
            );

            const consoleError = jest
                .spyOn(console, "error")
                .mockImplementation(() => {});

            try {
                const result = await processCleanupTask({
                    task,
                    deleteMedia,
                    now
                });

                expect(result).toEqual({
                    outcome: "retry_scheduled",
                    publicId: "process-failure-image",
                    attempts: 1
                });

                const saved = await WorkShowcaseMediaCleanup.findById(
                    task._id
                );

                expect(saved.status).toBe("pending");
                expect(saved.attempts).toBe(1);
                expect(saved.nextAttemptAt).toEqual(
                    new Date(now.getTime() + 60_000)
                );
                expect(saved.lastError).toBe(
                    "Cloudinary deletion failed"
                );
                expect(saved.lockToken).toBeNull();
            } finally {
                consoleError.mockRestore();
            }
        });
    });

    describe("processDueCleanupTasks", () => {
        it("processes due tasks and respects the batch size", async () => {
            await WorkShowcaseMediaCleanup.create([
                {
                    publicId: "batch-image-one",
                    status: "pending",
                    nextAttemptAt: new Date(Date.now() - 60_000)
                },
                {
                    publicId: "batch-image-two",
                    status: "pending",
                    nextAttemptAt: new Date(Date.now() - 60_000)
                },
                {
                    publicId: "batch-image-three",
                    status: "pending",
                    nextAttemptAt: new Date(Date.now() - 60_000)
                }
            ]);

            const deleteMedia = jest.fn().mockResolvedValue(undefined);

            const result = await processDueCleanupTasks({
                deleteMedia,
                batchSize: 2
            });

            expect(result.processed).toBe(2);
            expect(result.completed).toBe(2);
            expect(result.retriesScheduled).toBe(0);
            expect(result.leaseLost).toBe(0);
            expect(deleteMedia).toHaveBeenCalledTimes(2);

            expect(
                await WorkShowcaseMediaCleanup.countDocuments({
                    status: "pending"
                })
            ).toBe(1);
        });

        it("rejects invalid batch sizes", async () => {
            await expect(
                processDueCleanupTasks({
                    deleteMedia: jest.fn(),
                    batchSize: 0
                })
            ).rejects.toThrow(
                "Cleanup batch size must be between 1 and 100."
            );

            await expect(
                processDueCleanupTasks({
                    deleteMedia: jest.fn(),
                    batchSize: 101
                })
            ).rejects.toThrow(
                "Cleanup batch size must be between 1 and 100."
            );
        });

        it("requires a media deletion function", async () => {
            await expect(
                processDueCleanupTasks({})
            ).rejects.toThrow(
                "A media deletion function is required."
            );
        });
    });
});
