require("dotenv").config();

const mongoose = require("mongoose");

const connectDB = require("../config/database");

const {
    deleteWorkShowcaseMedia
} = require("../services/workShowcaseMediaService");

const {
    processDueCleanupTasks
} = require("../services/workShowcaseMediaCleanupService");

const run = async () => {
    try {
        await connectDB();

        const result = await processDueCleanupTasks({
            deleteMedia: deleteWorkShowcaseMedia,
            batchSize: 25
        });

        console.log("Work Showcase media cleanup result:");
        console.log(JSON.stringify(result, null, 2));

        if (result.leaseLost > 0) {
            process.exitCode = 1;
        }
    } finally {
        await mongoose.disconnect();
    }
};

run().catch(async (error) => {
    console.error(
        "Work Showcase media cleanup worker failed:",
        error
    );

    try {
        await mongoose.disconnect();
    } catch (disconnectError) {
        console.error(
            "Worker database disconnect failed:",
            disconnectError.message
        );
    }

    process.exitCode = 1;
});
