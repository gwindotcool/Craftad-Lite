// src/scripts/seeder.js

require("dotenv").config();
const mongoose = require("mongoose");

const User = require("../models/User");
const Admin = require("../models/Admin");
const Notification = require("../models/Notification");

const admins = [
    { name: "Super Admin", email: "admin@craftad.com", password: "Password123!", role: "super_admin" }
];

const users = [
    { firstName: "John", lastName: "Doe", fullName: "John Doe", email: "john@example.com", password: "password123", role: "customer" },
    { firstName: "Jane", lastName: "Smith", fullName: "Jane Smith", email: "jane@example.com", password: "password123", role: "artisan" }
];

// 1. EXPLICIT OPT-IN FAILSAFE
// The script will ONLY run if this specific environment variable is explicitly set to "YES".
// If the variable is missing, undefined, or typoed, the script aborts.
if (process.env.ALLOW_DB_SEEDING !== "YES") {
    console.error("CRITICAL DANGER: Seeding is disabled. Set ALLOW_DB_SEEDING=YES to proceed.");
    process.exit(1);
}

const connectDB = async () => {
    const mongoUri = process.env.MONGODB_URI;
    if (!mongoUri) {
        throw new Error("MONGODB_URI is undefined. Check your .env file.");
    }
    await mongoose.connect(mongoUri);
};

const importData = async () => {
    try {
        await connectDB();

        // 2. EXTRA PROTECTION: Verify database name before dropping data
        const dbName = mongoose.connection.db.databaseName;
        if (!dbName.includes("lite") && !dbName.includes("dev") && !dbName.includes("test")) {
            throw new Error(`Refusing to seed database named "${dbName}". Name must contain 'dev', 'test', or 'lite'.`);
        }

        console.log(`Connected to ${dbName}. Clearing collections...`);
        await Admin.deleteMany();
        await User.deleteMany();
        await Notification.deleteMany();

        // 3. TRIGGER MIDDLEWARE
        // Using .create() instead of insertMany() ensures your pre('save') password hashing hooks execute.
        console.log("Injecting data...");
        await Admin.create(admins);
        await User.create(users);

        console.log("Data Imported Successfully.");
    } catch (error) {
        console.error(`Import Error: ${error.message}`);
        process.exitCode = 1;
    } finally {
        // 4. GRACEFUL SHUTDOWN
        await mongoose.connection.close();
        process.exit();
    }
};

const destroyData = async () => {
    try {
        await connectDB();

        const dbName = mongoose.connection.db.databaseName;
        if (!dbName.includes("lite") && !dbName.includes("dev") && !dbName.includes("test")) {
            throw new Error(`Refusing to destroy database named "${dbName}".`);
        }

        console.log(`Connected to ${dbName}. Destroying data...`);
        await Admin.deleteMany();
        await User.deleteMany();
        await Notification.deleteMany();

        console.log("Data Destroyed Successfully.");
    } catch (error) {
        console.error(`Destroy Error: ${error.message}`);
        process.exitCode = 1;
    } finally {
        await mongoose.connection.close();
        process.exit();
    }
};

if (process.argv[2] === "-d") {
    destroyData();
} else {
    importData();
}