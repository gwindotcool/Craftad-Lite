process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";

require("./setup");

const request = require("supertest");
const app = require("../../app");
const User = require("../models/User");
const Notification = require("../models/Notification");
const Job = require("../models/Job");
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
        it("should reject requests without an authentication token", async () => {
            const res = await request(app)
                .get("/api/notifications");

            expect(res.statusCode).toBe(401);
        });
        it("should only return notifications belonging to the logged-in user", async () => {
            const anotherUser = await User.create({
                fullName: "Another User",
                email: "another@example.com",
                password: "password123",
                role: "customer"
            });

            await Notification.create([
                {
                    user: testUser._id,
                    type: "JOB_STARTED",
                    title: "My Notification",
                    message: "This belongs to me"
                },
                {
                    user: anotherUser._id,
                    type: "JOB_COMPLETED",
                    title: "Private Notification",
                    message: "This belongs to another user"
                }
            ]);

            const res = await request(app)
                .get("/api/notifications")
                .set("Authorization", `Bearer ${userToken}`);

            expect(res.statusCode).toBe(200);
            expect(res.body.count).toBe(1);
            expect(res.body.notifications).toHaveLength(1);
            expect(res.body.notifications[0].title).toBe("My Notification");
        });
        it("should paginate notifications and return correct metadata", async () => {
            await Notification.create([
                {
                    user: testUser._id,
                    type: "JOB_STARTED",
                    title: "Notification 1",
                    message: "First notification",
                    isRead: false,
                    createdAt: new Date("2026-01-01T10:00:00.000Z")
                },
                {
                    user: testUser._id,
                    type: "JOB_COMPLETED",
                    title: "Notification 2",
                    message: "Second notification",
                    isRead: false,
                    createdAt: new Date("2026-01-02T10:00:00.000Z")
                },
                {
                    user: testUser._id,
                    type: "JOB_CONFIRMED",
                    title: "Notification 3",
                    message: "Third notification",
                    isRead: true,
                    createdAt: new Date("2026-01-03T10:00:00.000Z")
                }
            ]);

            const res = await request(app)
                .get("/api/notifications?page=2&limit=1")
                .set("Authorization", `Bearer ${userToken}`);

            expect(res.statusCode).toBe(200);
            expect(res.body.count).toBe(1);
            expect(res.body.notifications).toHaveLength(1);

            // Newest first: page 1 is Notification 3; page 2 is Notification 2.
            expect(res.body.notifications[0].title).toBe("Notification 2");

            expect(res.body.meta).toMatchObject({
                total: 3,
                page: 2,
                pages: 3,
                unreadCount: 2
            });
        });
        it("should populate the associated job title and status", async () => {
            const job = await Job.create({
                customer: testUser._id,
                title: "Repair Electrical Wiring",
                description: "Repair damaged wiring in the living room",
                category: "electrician",
                location: "Ibadan",
                status: "in_progress"
            });

            await Notification.create({
                user: testUser._id,
                type: "JOB_STARTED",
                title: "Job Started",
                message: "Your artisan has started the job",
                job: job._id
            });

            const res = await request(app)
                .get("/api/notifications")
                .set("Authorization", `Bearer ${userToken}`);

            expect(res.statusCode).toBe(200);
            expect(res.body.notifications).toHaveLength(1);

            expect(res.body.notifications[0].job).toBeTruthy();
            expect(res.body.notifications[0].job.title).toBe(
                "Repair Electrical Wiring"
            );
            expect(res.body.notifications[0].job.status).toBe("in_progress");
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
        it("should not mark another user's notifications as read", async () => {
            const anotherUser = await User.create({
                fullName: "Another User",
                email: "another@example.com",
                password: "password123",
                role: "customer"
            });

            await Notification.create([
                {
                    user: testUser._id,
                    type: "JOB_STARTED",
                    title: "My Notification",
                    message: "My unread notification",
                    isRead: false
                },
                {
                    user: anotherUser._id,
                    type: "JOB_COMPLETED",
                    title: "Their Notification",
                    message: "Their unread notification",
                    isRead: false
                }
            ]);

            const res = await request(app)
                .patch("/api/notifications/read-all")
                .set("Authorization", `Bearer ${userToken}`);

            expect(res.statusCode).toBe(200);
            expect(res.body.modifiedCount).toBe(1);

            const anotherUsersNotification = await Notification.findOne({
                user: anotherUser._id
            });

            expect(anotherUsersNotification.isRead).toBe(false);
            expect(anotherUsersNotification.readAt).toBeNull();
        });
    });
});
