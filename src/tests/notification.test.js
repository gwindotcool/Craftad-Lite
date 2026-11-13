process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";

require("./setup");

const request = require("supertest");
const app = require("../../app");
const User = require("../models/User");
const Notification = require("../models/Notification");
const jwt = require("jsonwebtoken");

describe("Notification API Integration Tests", () => {
    let userToken;
    let testUser;

    const createToken = (user) => jwt.sign(
        {
            userId: user._id,
            role: user.role
        },
        process.env.JWT_SECRET,
        { expiresIn: "1h" }
    );

    beforeEach(async () => {
        testUser = await User.create({
            fullName: "John Doe",
            email: "john@example.com",
            password: "password123",
            role: "customer"
        });

        userToken = createToken(testUser);
    });

    describe("GET /api/notifications", () => {
        it("should retrieve the logged-in user's notifications and unread count", async () => {
            await Notification.create([
                {
                    user: testUser._id,
                    type: "JOB_STARTED",
                    title: "Job Started",
                    message: "Artisan started the work",
                    isRead: false
                },
                {
                    user: testUser._id,
                    type: "JOB_COMPLETED",
                    title: "Job Completed",
                    message: "Artisan completed the work",
                    isRead: false
                }
            ]);

            const res = await request(app)
                .get("/api/notifications")
                .set("Authorization", `Bearer ${userToken}`);

            expect(res.statusCode).toBe(200);
            expect(res.body.success).toBe(true);
            expect(res.body.count).toBe(2);
            expect(res.body.meta.unreadCount).toBe(2);
        });

        it("should return only unread notifications when unreadOnly=true", async () => {
            await Notification.create([
                {
                    user: testUser._id,
                    type: "JOB_STARTED",
                    title: "Unread",
                    message: "Unread notification",
                    isRead: false
                },
                {
                    user: testUser._id,
                    type: "JOB_COMPLETED",
                    title: "Read",
                    message: "Read notification",
                    isRead: true,
                    readAt: new Date()
                }
            ]);

            const res = await request(app)
                .get("/api/notifications?unreadOnly=true")
                .set("Authorization", `Bearer ${userToken}`);

            expect(res.statusCode).toBe(200);
            expect(res.body.count).toBe(1);
            expect(res.body.notifications).toHaveLength(1);
            expect(res.body.notifications[0].title).toBe("Unread");
            expect(res.body.meta.unreadCount).toBe(1);
        });

        it("should populate sender using the user's fullName field", async () => {
            const sender = await User.create({
                fullName: "Jane Smith",
                email: "jane@example.com",
                password: "password123",
                role: "artisan"
            });

            await Notification.create({
                user: testUser._id,
                sender: sender._id,
                type: "JOB_STARTED",
                title: "Job Started",
                message: "Jane started the job"
            });

            const res = await request(app)
                .get("/api/notifications")
                .set("Authorization", `Bearer ${userToken}`);

            expect(res.statusCode).toBe(200);
            expect(res.body.notifications[0].sender).toBeTruthy();
            expect(res.body.notifications[0].sender.fullName).toBe("Jane Smith");
        });
    });

    describe("PATCH /api/notifications/:notificationId/read", () => {
        it("should mark a notification as read and persist readAt", async () => {
            const notification = await Notification.create({
                user: testUser._id,
                type: "JOB_COMPLETED",
                title: "Test Notification",
                message: "Test message",
                isRead: false
            });

            const res = await request(app)
                .patch(`/api/notifications/${notification._id}/read`)
                .set("Authorization", `Bearer ${userToken}`);

            expect(res.statusCode).toBe(200);
            expect(res.body.success).toBe(true);
            expect(res.body.notification.isRead).toBe(true);
            expect(res.body.notification.readAt).toBeTruthy();

            const updated = await Notification.findById(notification._id);

            expect(updated.isRead).toBe(true);
            expect(updated.readAt).toBeInstanceOf(Date);
        });

        it("should not allow a user to mark another user's notification as read", async () => {
            const anotherUser = await User.create({
                fullName: "Another User",
                email: "another@example.com",
                password: "password123",
                role: "customer"
            });

            const notification = await Notification.create({
                user: anotherUser._id,
                type: "JOB_COMPLETED",
                title: "Private Notification",
                message: "This belongs to another user"
            });

            const res = await request(app)
                .patch(`/api/notifications/${notification._id}/read`)
                .set("Authorization", `Bearer ${userToken}`);

            expect(res.statusCode).toBe(404);

            const unchanged = await Notification.findById(notification._id);

            expect(unchanged.isRead).toBe(false);
            expect(unchanged.readAt).toBeNull();
        });
    });

    describe("PATCH /api/notifications/read-all", () => {
        it("should mark all unread user notifications as read and persist readAt", async () => {
            await Notification.create([
                {
                    user: testUser._id,
                    type: "JOB_STARTED",
                    title: "N1",
                    message: "M1",
                    isRead: false
                },
                {
                    user: testUser._id,
                    type: "JOB_COMPLETED",
                    title: "N2",
                    message: "M2",
                    isRead: false
                }
            ]);

            const res = await request(app)
                .patch("/api/notifications/read-all")
                .set("Authorization", `Bearer ${userToken}`);

            expect(res.statusCode).toBe(200);
            expect(res.body.success).toBe(true);
            expect(res.body.modifiedCount).toBe(2);

            const notifications = await Notification.find({
                user: testUser._id
            });

            expect(notifications).toHaveLength(2);

            notifications.forEach((notification) => {
                expect(notification.isRead).toBe(true);
                expect(notification.readAt).toBeInstanceOf(Date);
            });

            const unreadCount = await Notification.countDocuments({
                user: testUser._id,
                isRead: false
            });

            expect(unreadCount).toBe(0);
        });
    });
});
