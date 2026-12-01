
require("dotenv").config();

const mongoose = require("mongoose");
const { MongoClient } = mongoose.mongo;

const { isDeepStrictEqual } = require("node:util");

const EXPECTED_DATABASE = "craftad_Lite_DB";

const indexDefinitions = [
    {
        collection: "reviews",
        name: "artisan_1",
        key: { artisan: 1 },
        options: {}
    },
    {
        collection: "jobs",
        name: "assignedArtisan_1_verifiedWork_isVerified_1",
        key: {
            assignedArtisan: 1,
            "verifiedWork.isVerified": 1
        },
        options: {}
    },
    {
        collection: "artisanmedias",
        name: "publicId_1",
        key: { publicId: 1 },
        options: { unique: true }
    },
    {
        collection: "artisanprofiles",
        name: "user_1",
        key: { user: 1 },
        options: { unique: true }
    },
    {
        collection: "artisanmedias",
        name: "artisan_1_position_1_uploadedAt_-1",
        key: {
            artisan: 1,
            position: 1,
            uploadedAt: -1
        },
        options: {}
    },
    {
        collection: "wallets",
        name: "user_1",
        key: { user: 1 },
        options: { unique: true }
    },
    {
        collection: "transactions",
        name: "reference_1",
        key: { reference: 1 },
        options: { unique: true }
    },
    {
        collection: "transactions",
        name: "user_1_type_1_idempotencyKey_1",
        key: {
            user: 1,
            type: 1,
            idempotencyKey: 1
        },

        options: {
            unique: true,
            partialFilterExpression: {
                idempotencyKey: { $type: "string" }
            }
        }
    },
    {
        collection: "reviews",
        name: "job_1",
        key: { job: 1 },
        options: { unique: true }
    },
    {
        collection: "conversations",
        name: "application_1",
        key: { application: 1 },
        options: { unique: true }
    },
    {
        collection: "conversations",
        name: "job_1",
        key: { job: 1 },
        options: {}
    },
    {
        collection: "workshowcasemediacleanups",
        name: "publicId_1",
        key: { publicId: 1 },
        options: { unique: true }
    },
    {
        collection: "workshowcasemediacleanups",
        name: "status_1_nextAttemptAt_1_createdAt_1",
        key: {
            status: 1,
            nextAttemptAt: 1,
            createdAt: 1
        },
        options: {}
    },
    {
        collection: "workshowcasemediacleanups",
        name: "status_1_lockExpiresAt_1",
        key: {
            status: 1,
            lockExpiresAt: 1
        },
        options: {}
    },
];

function sameKey(existingKey, expectedKey) {
    return JSON.stringify(existingKey) === JSON.stringify(expectedKey);
}

function validateIndexOptions(existingIndex, expectedOptions) {
    const expectedUnique = expectedOptions.unique === true;
    const existingUnique = existingIndex.unique === true;

    if (expectedUnique !== existingUnique) {
        throw new Error(
            `Index ${existingIndex.name} has different uniqueness settings. Manual review required.`
        );
    }

    const expectedPartialFilter =
        expectedOptions.partialFilterExpression || null;

    const existingPartialFilter =
        existingIndex.partialFilterExpression || null;

    if (!isDeepStrictEqual(
        expectedPartialFilter,
        existingPartialFilter
    )) {
        throw new Error(
            `Index ${existingIndex.name} has a different partial filter. Manual review required.`
        );
    }

    const expectedSparse = expectedOptions.sparse === true;
    const existingSparse = existingIndex.sparse === true;

    if (expectedSparse !== existingSparse) {
        throw new Error(
            `Index ${existingIndex.name} has different sparse settings. Manual review required.`
        );
    }

    const expectedCollation = expectedOptions.collation || null;
    const existingCollation = existingIndex.collation || null;

    if (!isDeepStrictEqual(expectedCollation, existingCollation)) {
        throw new Error(
            `Index ${existingIndex.name} has different collation settings. Manual review required.`
        );
    }
    const expectedExpireAfterSeconds =
        expectedOptions.expireAfterSeconds ?? null;

    const existingExpireAfterSeconds =
        existingIndex.expireAfterSeconds ?? null;

    if (expectedExpireAfterSeconds !== existingExpireAfterSeconds) {
        throw new Error(
            `Index ${existingIndex.name} has different TTL settings. Manual review required.`
        );
    }

    const expectedHidden = expectedOptions.hidden === true;
    const existingHidden = existingIndex.hidden === true;

    if (expectedHidden !== existingHidden) {
        throw new Error(
            `Index ${existingIndex.name} has different hidden settings. Manual review required.`
        );
    }
}

async function inspectIndexes(collection) {
    return collection.listIndexes().toArray();
}

async function checkDuplicatePublicIds(collection) {
    return collection.aggregate([
        {
            $group: {
                _id: "$publicId",
                count: { $sum: 1 }
            }
        },
        {
            $match: {
                count: { $gt: 1 }
            }
        },
        { $limit: 5 }
    ]).toArray();
}

async function checkDuplicateTransactionIdempotencyKeys(collection) {
    return collection.aggregate([
        {
            $match: {
                idempotencyKey: { $type: "string" }
            }
        },
        {
            $group: {
                _id: {
                    user: "$user",
                    type: "$type",
                    idempotencyKey: "$idempotencyKey"
                },
                count: { $sum: 1 }
            }
        },
        {
            $match: {
                count: { $gt: 1 }
            }
        },
        { $limit: 5 }
    ]).toArray();
}
async function checkDuplicateFieldValues(collection, field) {
    return collection.aggregate([
        {
            $group: {
                _id: `$${field}`,
                count: { $sum: 1 }
            }
        },
        {
            $match: {
                count: { $gt: 1 }
            }
        },
        { $limit: 5 }
    ]).toArray();
}
async function checkMissingFieldValues(collection, field) {
    const conditions = [
        { [field]: { $exists: false } },
        { [field]: null }
    ];

    if (field === "reference" || field === "publicId") {
        conditions.push({ [field]: "" });
    }

    return collection.countDocuments({
        $or: conditions
    });
}

async function runMigration({
                                uri = process.env.MONGODB_URI,
                                applyChanges = false,
                                expectedDatabase = EXPECTED_DATABASE,
                                MongoClientClass = MongoClient
                            } = {}) {
    if (!uri) {
        throw new Error("MONGODB_URI is missing.");
    }

    const client = new MongoClientClass(uri, {
        serverSelectionTimeoutMS: 10000
    });

    try {
        await client.connect();

        const database = client.db();
        const databaseName = database.databaseName;

        console.log("\n========== INDEX MIGRATION ==========");
        console.log("Connected database:", databaseName);
        console.log("Mode:", applyChanges ? "APPLY" : "DRY RUN");

        if (databaseName !== expectedDatabase) {
            throw new Error(
                `Wrong database. Expected ${expectedDatabase}, received ${databaseName}.`
            );
        }

        const existingCollections = await database
            .listCollections({}, { nameOnly: true })
            .toArray();

        const collectionNames = new Set(
            existingCollections.map(item => item.name)
        );

        // PHASE 1: PREFLIGHT
        // Validate every definition before creating collections or indexes.
        const indexesToCreate = [];
        const missingCollectionsToCreate = new Set();

        const OPTIONAL_COLLECTIONS = new Set([
            "workshowcasemediacleanups"
        ]);

        console.log("\n========== PREFLIGHT ==========");

        for (const definition of indexDefinitions) {
            console.log(`\nCollection: ${definition.collection}`);
            console.log(`Index: ${definition.name}`);

            const collectionExists = collectionNames.has(
                definition.collection
            );

            if (
                !collectionExists &&
                !OPTIONAL_COLLECTIONS.has(definition.collection)
            ) {
                throw new Error(
                    `Collection ${definition.collection} does not exist.`
                );
            }

            if (!collectionExists) {
                missingCollectionsToCreate.add(definition.collection);

                console.log(
                    "Optional collection is missing; creation deferred until apply:",
                    definition.collection
                );
            }

            const collection = database.collection(definition.collection);

            // listIndexes on a nonexistent collection would fail.
            // A missing optional collection is empty by definition.
            const existingIndexes = collectionExists
                ? await inspectIndexes(collection)
                : [];

            const sameKeyIndex = existingIndexes.find(index =>
                sameKey(index.key, definition.key)
            );

            if (sameKeyIndex) {
                validateIndexOptions(sameKeyIndex, definition.options);

                console.log(
                    `Already exists with matching definition: ${sameKeyIndex.name}`
                );

                continue;
            }

            const conflictingName = existingIndexes.find(
                index => index.name === definition.name
            );

            if (conflictingName) {
                throw new Error(
                    `Index name ${definition.name} already exists with a different definition.`
                );
            }

            // Validate data before scheduling unique indexes for creation.
            // A missing optional collection has no records to validate yet.
            if (collectionExists && definition.name === "publicId_1") {
                const duplicates = await checkDuplicatePublicIds(collection);

                if (duplicates.length > 0) {
                    console.error("Duplicate publicId values found:", duplicates);

                    throw new Error(
                        "Duplicate publicId values found. Cannot safely create the unique index."
                    );
                }

                const missingPublicIds = await checkMissingFieldValues(
                    collection,
                    "publicId"
                );

                if (missingPublicIds > 0) {
                    throw new Error(
                        `Found ${missingPublicIds} artisan media records with missing, null, or empty publicIds. Cannot create the unique publicId index.`
                    );
                }
            }

            if (definition.name === "user_1_type_1_idempotencyKey_1") {
                const duplicates =
                    await checkDuplicateTransactionIdempotencyKeys(collection);

                if (duplicates.length > 0) {
                    console.error(
                        "Duplicate transaction idempotency keys found:",
                        duplicates
                    );

                    throw new Error(
                        "Duplicate (user, type, idempotencyKey) combinations found. Cannot safely create the unique index."
                    );
                }
            }

            if (
                ["wallets", "artisanprofiles"].includes(definition.collection) &&
                definition.name === "user_1"
            ) {
                const isWallet = definition.collection === "wallets";
                const ownerLabel = isWallet ? "wallet" : "artisan profile";
                const recordsLabel = isWallet ? "wallets" : "artisan profiles";

                const duplicates = await checkDuplicateFieldValues(
                    collection,
                    "user"
                );

                if (duplicates.length > 0) {
                    console.error(
                        `Duplicate ${ownerLabel} owners found:`,
                        duplicates
                    );

                    throw new Error(
                        `Duplicate ${ownerLabel} owners found. Cannot safely create the unique ${ownerLabel} index.`
                    );
                }

                const missingOwners = await checkMissingFieldValues(
                    collection,
                    "user"
                );

                if (missingOwners > 0) {
                    throw new Error(
                        `Found ${missingOwners} ${recordsLabel} with missing or null owners. Cannot create the unique ${ownerLabel} index.`
                    );
                }
            }


            if (definition.name === "reference_1") {
                const duplicates = await checkDuplicateFieldValues(
                    collection,
                    "reference"
                );

                if (duplicates.length > 0) {
                    console.error(
                        "Duplicate transaction references found:",
                        duplicates
                    );

                    throw new Error(
                        "Duplicate transaction references found. Cannot safely create the unique transaction reference index."
                    );
                }

                const missingReferences = await checkMissingFieldValues(
                    collection,
                    "reference"
                );

                if (missingReferences > 0) {
                    throw new Error(
                        `Found ${missingReferences} transactions with missing, null, or empty references. Cannot create the unique transaction reference index.`
                    );
                }
            }
            if (
                definition.collection === "reviews" &&
                definition.name === "job_1"
            ) {
                const duplicates = await checkDuplicateFieldValues(
                    collection,
                    "job"
                );

                if (duplicates.length > 0) {
                    console.error("Duplicate review job references found:", duplicates);

                    throw new Error(
                        "Duplicate review job references found. Cannot safely create the unique review job index."
                    );
                }

                const missingReviewJobs = await checkMissingFieldValues(
                    collection,
                    "job"
                );

                if (missingReviewJobs > 0) {
                    throw new Error(
                        `Found ${missingReviewJobs} reviews with missing or null job references. Cannot create the unique review job index.`
                    );
                }
            }

            indexesToCreate.push({
                definition,
                collection
            });

            console.log("Preflight passed. Index is missing:", definition.name);
        }

        // No index creation has happened before this point.
        console.log("\nPreflight completed successfully.");
        console.log("Missing indexes:", indexesToCreate.length);

        // DRY RUN: report what would be created, without changing the database.
        if (!applyChanges) {
            for (const collectionName of missingCollectionsToCreate) {
                console.log(
                    "Missing. Would create collection:",
                    collectionName
                );
            }

            for (const { definition } of indexesToCreate) {
                console.log("Missing. Would create:", definition.name);
            }

            console.log("\nIndex migration dry run finished.");
            return;
        }

        // PHASE 2: APPLY
        // This phase starts only after every preflight check succeeds.
        console.log("\n========== APPLY INDEXES ==========");

        // Create optional collections only after the entire preflight passes.
        for (const collectionName of missingCollectionsToCreate) {
            await database.createCollection(collectionName);
            collectionNames.add(collectionName);

            console.log("Created collection:", collectionName);
        }

        for (const { definition, collection } of indexesToCreate) {
            await collection.createIndex(
                definition.key,
                {
                    ...definition.options,
                    name: definition.name
                }
            );

            console.log("Created:", definition.name);
        }

        console.log("\nIndex migration finished.");
    } finally {
        await client.close();
    }
}

module.exports = {
    indexDefinitions,
    runMigration,
    validateIndexOptions,
    checkDuplicateFieldValues,
    checkMissingFieldValues,
    checkDuplicatePublicIds,
    checkDuplicateTransactionIdempotencyKeys
};

if (require.main === module) {
    runMigration({
        applyChanges: process.argv.includes("--apply")
    }).catch(error => {
        console.error("\nIndex migration failed:", error.message);
        process.exitCode = 1;
    });
}
