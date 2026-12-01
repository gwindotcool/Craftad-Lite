
const mongoose = require("mongoose");
const { MongoClient } = mongoose.mongo;
const { MongoMemoryReplSet } = require("mongodb-memory-server");

const {
    indexDefinitions,
    runMigration,
    validateIndexOptions
} = require("../scripts/createProductionIndexes");

jest.setTimeout(60000);

describe("Production index migration", () => {
    let replSet;
    let client;
    let database;
    let uri;

    const DATABASE_NAME = "craftad_Lite_DB";

    async function prepareCollections({ omit = [] } = {}) {
        await database.dropDatabase();

        const collectionNames = [
            ...new Set(indexDefinitions.map(item => item.collection))
        ];

        for (const name of collectionNames) {
            if (!omit.includes(name)) {
                await database.createCollection(name);
            }
        }
    }

    async function findIndex(collectionName, indexName) {
        const collections = await database
            .listCollections({ name: collectionName }, { nameOnly: true })
            .toArray();

        if (collections.length === 0) {
            return undefined;
        }

        const indexes = await database
            .collection(collectionName)
            .listIndexes()
            .toArray();

        return indexes.find(index => index.name === indexName);
    }

    beforeAll(async () => {
        replSet = await MongoMemoryReplSet.create({
            replSet: { count: 1 }
        });

        uri = replSet.getUri(DATABASE_NAME);

        client = new MongoClient(uri);
        await client.connect();

        database = client.db(DATABASE_NAME);
    });

    beforeEach(async () => {
        await prepareCollections();

        jest.spyOn(console, "log").mockImplementation(() => {});
        jest.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    afterAll(async () => {
        if (client) {
            await client.close();
        }

        if (replSet) {
            await replSet.stop();
        }
    });

    test("exports all fourteen expected index definitions", () => {
        expect(indexDefinitions).toHaveLength(14);
    });
    expect(indexDefinitions).toContainEqual({
        collection: "artisanprofiles",
        name: "user_1",
        key: { user: 1 },
        options: { unique: true }
    });

    test("dry run reports missing indexes without creating them", async () => {
        await runMigration({
            uri,
            applyChanges: false
        });

        for (const definition of indexDefinitions) {
            const index = await findIndex(
                definition.collection,
                definition.name
            );

            expect(index).toBeUndefined();
        }
    });

    test("dry run tolerates a missing cleanup collection without creating it", async () => {
        await prepareCollections({
            omit: ["workshowcasemediacleanups"]
        });

        await runMigration({
            uri,
            applyChanges: false
        });

        const collections = await database
            .listCollections({ name: "workshowcasemediacleanups" })
            .toArray();

        expect(collections).toHaveLength(0);

        const cleanupDefinitions = indexDefinitions.filter(
            item => item.collection === "workshowcasemediacleanups"
        );

        for (const definition of cleanupDefinitions) {
            expect(
                await findIndex(definition.collection, definition.name)
            ).toBeUndefined();
        }
    });

    test("apply mode creates a missing cleanup collection and its indexes", async () => {
        await prepareCollections({
            omit: ["workshowcasemediacleanups"]
        });

        await runMigration({
            uri,
            applyChanges: true
        });

        const collections = await database
            .listCollections({ name: "workshowcasemediacleanups" })
            .toArray();

        expect(collections).toHaveLength(1);

        const cleanupDefinitions = indexDefinitions.filter(
            item => item.collection === "workshowcasemediacleanups"
        );

        for (const definition of cleanupDefinitions) {
            const index = await findIndex(
                definition.collection,
                definition.name
            );

            expect(index).toBeDefined();

            if (definition.options.unique) {
                expect(index.unique).toBe(true);
            }
        }
    });

    test("does not create a missing cleanup collection when another preflight check fails", async () => {
        await prepareCollections({
            omit: ["workshowcasemediacleanups"]
        });

        await database.collection("transactions").insertMany([
            {
                user: "user-1",
                type: "wallet_fund",
                reference: "REF-1",
                idempotencyKey: "duplicate-request"
            },
            {
                user: "user-1",
                type: "wallet_fund",
                reference: "REF-2",
                idempotencyKey: "duplicate-request"
            }
        ]);

        await expect(
            runMigration({
                uri,
                applyChanges: true
            })
        ).rejects.toThrow(
            "Duplicate (user, type, idempotencyKey)"
        );

        const collections = await database
            .listCollections({ name: "workshowcasemediacleanups" })
            .toArray();

        expect(collections).toHaveLength(0);

        for (const definition of indexDefinitions) {
            expect(
                await findIndex(definition.collection, definition.name)
            ).toBeUndefined();
        }
    });

    test("still rejects other missing collections before creating any indexes", async () => {
        await database.dropCollection("jobs");

        await expect(
            runMigration({
                uri,
                applyChanges: true
            })
        ).rejects.toThrow(
            "Collection jobs does not exist"
        );

        expect(
            await findIndex("reviews", "artisan_1")
        ).toBeUndefined();
    });

    test("rejects a database name that does not match the expected database", async () => {
        await expect(
            runMigration({
                uri,
                applyChanges: false,
                expectedDatabase: "wrong_database"
            })
        ).rejects.toThrow("Wrong database");
    });

    test("creates all fourteen indexes in apply mode", async () => {
        await runMigration({
            uri,
            applyChanges: true
        });

        for (const definition of indexDefinitions) {
            const index = await findIndex(
                definition.collection,
                definition.name
            );

            expect(index).toBeDefined();

            if (definition.options.unique) {
                expect(index.unique).toBe(true);
            }
        }
    });

    test("accepts existing indexes and safely handles a repeated migration", async () => {
        await runMigration({
            uri,
            applyChanges: true
        });

        await expect(
            runMigration({
                uri,
                applyChanges: true
            })
        ).resolves.toBeUndefined();

        for (const definition of indexDefinitions) {
            const index = await findIndex(
                definition.collection,
                definition.name
            );

            expect(index).toBeDefined();
        }
    });

    test("blocks creation of the wallet unique index when owners are duplicated", async () => {
        await database.collection("wallets").insertMany([
            { user: "user-1", balance: 1000 },
            { user: "user-1", balance: 2000 }
        ]);

        await expect(
            runMigration({
                uri,
                applyChanges: true
            })
        ).rejects.toThrow("Duplicate wallet owners");

        expect(
            await findIndex("wallets", "user_1")
        ).toBeUndefined();
    });

    test("blocks creation of the wallet unique index when an owner is missing", async () => {
        await database.collection("wallets").insertOne({
            balance: 1000
        });

        await expect(
            runMigration({
                uri,
                applyChanges: true
            })
        ).rejects.toThrow("wallets with missing or null owners");

        expect(
            await findIndex("wallets", "user_1")
        ).toBeUndefined();
    });

    test("blocks creation of the transaction reference index when references are duplicated", async () => {
        await database.collection("transactions").insertMany([
            { user: "user-1", reference: "PAY-123" },
            { user: "user-2", reference: "PAY-123" }
        ]);

        await expect(
            runMigration({
                uri,
                applyChanges: true
            })
        ).rejects.toThrow("Duplicate transaction references");

        expect(
            await findIndex("transactions", "reference_1")
        ).toBeUndefined();
    });

    test("blocks creation of the transaction reference index when a reference is missing", async () => {
        await database.collection("transactions").insertOne({
            user: "user-1"
        });

        await expect(
            runMigration({
                uri,
                applyChanges: true
            })
        ).rejects.toThrow("transactions with missing, null, or empty references");

        expect(
            await findIndex("transactions", "reference_1")
        ).toBeUndefined();
    });

    test("blocks duplicate transaction idempotency keys", async () => {
        await database.collection("transactions").insertMany([
            {
                user: "user-1",
                type: "wallet_fund",
                reference: "REF-1",
                idempotencyKey: "deposit-request-1"
            },
            {
                user: "user-1",
                type: "wallet_fund",
                reference: "REF-2",
                idempotencyKey: "deposit-request-1"
            }
        ]);
        await expect(
            runMigration({
                uri,
                applyChanges: true
            })
        ).rejects.toThrow("Duplicate (user, type, idempotencyKey)");
    });

    test("creates no indexes when the final preflight check fails", async () => {
        await database.collection("transactions").insertMany([
            {
                user: "user-1",
                type: "wallet_fund",
                reference: "REF-1",
                idempotencyKey: "duplicate-request"
            },
            {
                user: "user-1",
                type: "wallet_fund",
                reference: "REF-2",
                idempotencyKey: "duplicate-request"
            }
        ]);

        await expect(
            runMigration({
                uri,
                applyChanges: true
            })
        ).rejects.toThrow(
            "Duplicate (user, type, idempotencyKey)"
        );

        for (const definition of indexDefinitions) {
            const index = await findIndex(
                definition.collection,
                definition.name
            );

            expect(index).toBeUndefined();
        }
    });

    test("blocks duplicate public IDs", async () => {
        await database.collection("artisanmedias").insertMany([
            { publicId: "media-123" },
            { publicId: "media-123" }
        ]);

        await expect(
            runMigration({
                uri,
                applyChanges: true
            })
        ).rejects.toThrow("Duplicate publicId");
    });
    test("blocks duplicate review job references", async () => {
        await database.collection("reviews").insertMany([
            { job: "job-1" },
            { job: "job-1" }
        ]);

        await expect(
            runMigration({
                uri,
                applyChanges: true
            })
        ).rejects.toThrow("Duplicate review job references");

        expect(
            await findIndex("reviews", "job_1")
        ).toBeUndefined();
    });

    test.each([
        ["missing", {}],
        ["null", { job: null }]
    ])(
        "blocks creation of the unique review job index when a job reference is %s",
        async (description, review) => {
            await database.collection("reviews").insertOne(review);

            await expect(
                runMigration({
                    uri,
                    applyChanges: true
                })
            ).rejects.toThrow(
                "reviews with missing or null job references"
            );

            for (const definition of indexDefinitions) {
                const index = await findIndex(
                    definition.collection,
                    definition.name
                );

                expect(index).toBeUndefined();
            }
        }
    );
    test.each([
        ["missing", {}],
        ["null", { publicId: null }],
        ["empty", { publicId: "" }]
    ])(
        "blocks creation of the publicId index when a publicId is %s",
        async (description, media) => {
            await database.collection("artisanmedias").insertOne(media);

            await expect(
                runMigration({
                    uri,
                    applyChanges: true
                })
            ).rejects.toThrow(
                "artisan media records with missing, null, or empty publicIds"
            );

            for (const definition of indexDefinitions) {
                const index = await findIndex(
                    definition.collection,
                    definition.name
                );

                expect(index).toBeUndefined();
            }
        }
    );
    test("rejects an existing index with incompatible sparse settings", () => {
        expect(() => validateIndexOptions(
            {
                name: "user_1",
                unique: true,
                sparse: true
            },
            {
                unique: true
            }
        )).toThrow("different sparse settings");
    });

    test("rejects an existing index with incompatible collation settings", () => {
        expect(() => validateIndexOptions(
            {
                name: "reference_1",
                unique: true,
                collation: {
                    locale: "en",
                    strength: 2
                }
            },
            {
                unique: true
            }
        )).toThrow("different collation settings");
    });

    test("accepts matching index options", () => {
        expect(() => validateIndexOptions(
            {
                name: "user_1",
                unique: true
            },
            {
                unique: true
            }
        )).not.toThrow();
    });
    test("rejects an existing index with incompatible TTL settings", () => {
        expect(() => validateIndexOptions(
            {
                name: "user_1",
                unique: true,
                expireAfterSeconds: 3600
            },
            {
                unique: true
            }
        )).toThrow("different TTL settings");
    });

    test("rejects an existing hidden index when the expected index is visible", () => {
        expect(() => validateIndexOptions(
            {
                name: "user_1",
                unique: true,
                hidden: true
            },
            {
                unique: true
            }
        )).toThrow("different hidden settings");
    });
    test("creates correct conversation indexes and allows multiple conversations per job", async () => {
        const sharedJobId = new mongoose.Types.ObjectId();

        // These duplicate job references are intentional.
        await database.collection("conversations").insertMany([
            {
                application: new mongoose.Types.ObjectId(),
                job: sharedJobId
            },
            {
                application: new mongoose.Types.ObjectId(),
                job: sharedJobId
            }
        ]);

        await runMigration({
            uri,
            applyChanges: true
        });

        const applicationIndex = await findIndex(
            "conversations",
            "application_1"
        );

        const jobIndex = await findIndex(
            "conversations",
            "job_1"
        );

        expect(applicationIndex).toBeDefined();
        expect(applicationIndex.unique).toBe(true);

        expect(jobIndex).toBeDefined();
        expect(jobIndex.unique).not.toBe(true);

        // A third conversation for the same job must also be allowed.
        await database.collection("conversations").insertOne({
            application: new mongoose.Types.ObjectId(),
            job: sharedJobId
        });

        const conversationCount = await database
            .collection("conversations")
            .countDocuments({ job: sharedJobId });

        expect(conversationCount).toBe(3);
    });
});
