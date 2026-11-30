
require("./setup.js");

process.env.JWT_SECRET = "test_super_secret_key_for_jest";
process.env.NODE_ENV = "test";

const request = require("supertest");
const jwt = require("jsonwebtoken");
const app = require("../../app");
const mongoose = require("mongoose");

const User = require("../models/User");
const Job = require("../models/Job");
const Application = require("../models/Application");
const Notification = require("../models/Notification");
const Wallet = require("../models/Wallet");
const PlatformWallet = require("../models/PlatformWallet");
const Escrow = require("../models/Escrow");
const Transaction = require("../models/Transaction");
const ArtisanProfile = require("../models/ArtisanProfile");
const Conversation = require("../models/Conversation");
const PriceOffer = require("../models/PriceOffer");
const {reconcileApplicationAcceptance} = require("../services/paymentReconciliationService");
const generateToken = (id, role) =>
    jwt.sign(
        { _id: id, id, userId: id, role },
        process.env.JWT_SECRET
    );

describe("Application acceptance and escrow integration", () => {
    let customer;
    let artisan;
    let secondArtisan;
    let customerToken;

    const jobPrice = 20000;

    // Create the customer, artisans, wallet, job, and applications.

    const createTestScenario = async (walletBalance = 100000) => {
        customer = await User.create({
            fullName: "Test Customer",
            email: "customer@test.com",
            password: "password123",
            role: "customer"
        });

        artisan = await User.create({
            fullName: "Test Artisan",
            email: "artisan@test.com",
            password: "password123",
            role: "artisan"
        });

        secondArtisan = await User.create({
            fullName: "Second Artisan",
            email: "secondartisan@test.com",
            password: "password123",
            role: "artisan"
        });
        // Create real artisan profiles for acceptance tests.
        // Coordinates here are test fixtures, not production defaults.
        await ArtisanProfile.create([
            {
                user: artisan._id,
                skills: ["electrician"],
                yearsOfExperience: 5,
                bio: "Test artisan profile.",
                serviceAreas: ["Lagos"],
                location: {
                    type: "Point",
                    coordinates: [3.3792, 6.5244]
                }
            },
            {
                user: secondArtisan._id,
                skills: ["plumber"],
                yearsOfExperience: 3,
                bio: "Second test artisan profile.",
                serviceAreas: ["Lagos"],
                location: {
                    type: "Point",
                    coordinates: [3.3800, 6.5250]
                }
            }
        ]);

        customerToken = generateToken(customer._id, "customer");

        await Wallet.create({
            user: customer._id,
            balance: walletBalance,
            currency: "NGN"
        });

        const job = await Job.create({
            customer: customer._id,
            title: "Repair electrical wiring",
            description: "Test job for application acceptance",
            category: "electrician",
            budget: jobPrice,
            location: "Lagos",
            status: "open"
        });

        // 1. Create the artisan's application.
        const application = await Application.create({
            artisan: artisan._id,
            job: job._id,
            message: "I can handle this job.",
            proposedPrice: jobPrice,
            status: "pending"
        });

        // 2. Create the private conversation for this application.
        const conversation = await Conversation.create({
            application: application._id,
            job: job._id,
            customer: customer._id,
            artisan: artisan._id
        });

        // 3. Create the artisan's initial pending price offer.
        const initialOffer = await PriceOffer.create({
            application: application._id,
            conversation: conversation._id,
            proposedBy: artisan._id,
            amount: jobPrice,
            status: "pending"
        });

        // 4. Link the offer to the application and start negotiation.
        application.currentOffer = initialOffer._id;
        application.status = "negotiating";

        await application.save();

        // 5. Create a competing application.
        const competingApplication = await Application.create({
            artisan: secondArtisan._id,
            job: job._id,
            message: "I am also interested in this job.",
            proposedPrice: 22000,
            status: "pending"
        });
        const competingConversation = await Conversation.create({
            application: competingApplication._id,
            job: job._id,
            customer: customer._id,
            artisan: secondArtisan._id
        });

        const competingOffer = await PriceOffer.create({
            application: competingApplication._id,
            conversation: competingConversation._id,
            proposedBy: secondArtisan._id,
            amount: 22000,
            status: "pending"
        });

        competingApplication.currentOffer = competingOffer._id;
        competingApplication.status = "negotiating";
        await competingApplication.save();


        return {
            job,
            application,
            competingApplication,
            conversation,
            initialOffer,
            competingConversation,
            competingOffer
        };
    };

    // --------------------------------------------------
    // TEST 1: SUCCESSFUL APPLICATION ACCEPTANCE
    // --------------------------------------------------

    describe("Successful acceptance", () => {
        it("should accept an application and create the escrow record", async () => {
            const {
                job,
                application,
                competingApplication,
                conversation,
                initialOffer,
                competingConversation,
                competingOffer
            } = await createTestScenario();

            const response = await request(app)
                .patch(`/api/applications/accept/${application._id}`)
                .set("Authorization", `Bearer ${customerToken}`);

            expect(response.status).toBe(200);

            // Customer wallet should be debited.
            const updatedWallet = await Wallet.findOne({
                user: customer._id
            });

            expect(updatedWallet.balance).toBe(80000);

            // Platform wallet should hold the escrow funds.
            const platformWallet = await PlatformWallet.findOne({
                key: "main"
            });

            expect(platformWallet).not.toBeNull();
            expect(platformWallet.escrowBalance).toBe(jobPrice);

            // Escrow record should exist.
            const escrow = await Escrow.findOne({
                job: job._id
            });

            expect(escrow).not.toBeNull();
            expect(escrow.client.toString()).toBe(customer._id.toString());
            expect(escrow.artisan.toString()).toBe(artisan._id.toString());
            expect(escrow.amount).toBe(jobPrice);
            expect(escrow.paymentStatus).toBe("paid");
            expect(escrow.escrowStatus).toBe("HELD");

            // Transaction record should exist.
            const transaction = await Transaction.findOne({
                job: job._id
            });

            expect(transaction).not.toBeNull();
            expect(transaction.type).toBe("job_payment_escrow");
            expect(transaction.status).toBe("successful");
            expect(transaction.amount).toBe(jobPrice);
            expect(transaction.reference).toBe(escrow.reference);

            // Job should now be assigned.
            const updatedJob = await Job.findById(job._id);

            expect(updatedJob.status).toBe("assigned");
            expect(updatedJob.travelConfirmation).toBeNull();
            expect(updatedJob.agreedPrice).toBe(jobPrice);
            expect(updatedJob.assignedArtisan).toBeDefined();

            // Accepted application should be updated.
            const updatedApplication = await Application.findById(
                application._id
            );

            expect(updatedApplication.status).toBe("accepted");

            // Other pending applications should be rejected.
            const updatedCompetingApplication =
                await Application.findById(competingApplication._id);

            expect(updatedCompetingApplication.status).toBe("rejected");

            // ============================================
// CONVERSATION LIFECYCLE ASSERTIONS
// ============================================

// The winning application's conversation must remain open.
            const acceptedConversation = await Conversation.findById(
                conversation._id
            );

            expect(acceptedConversation).not.toBeNull();
            expect(acceptedConversation.isClosed).toBe(false);


// The competing application's conversation must be closed.
            const rejectedConversation = await Conversation.findById(
                competingConversation._id
            );

            expect(rejectedConversation).not.toBeNull();
            expect(rejectedConversation.isClosed).toBe(true);


// ============================================
// PRICE OFFER LIFECYCLE ASSERTIONS
// ============================================

// The winning offer must remain accepted.
            const acceptedOffer = await PriceOffer.findById(
                initialOffer._id
            );

            expect(acceptedOffer).not.toBeNull();
            expect(acceptedOffer.status).toBe("accepted");


// The competing pending offer must be rejected.
            const rejectedOffer = await PriceOffer.findById(
                competingOffer._id
            );

            expect(rejectedOffer).not.toBeNull();
            expect(rejectedOffer.status).toBe("rejected");

            expect(rejectedOffer.respondedBy.toString()).toBe(
                customer._id.toString()
            );

            // Artisan profile should have been created.
            const artisanProfile = await ArtisanProfile.findOne({
                user: artisan._id
            });

            expect(artisanProfile).not.toBeNull();
        });

        it("should let the artisan accept a customer counteroffer while charging only the customer", async () => {
            const { job, application, initialOffer } =
                await createTestScenario(100000);

            const artisanWalletBalance = 50000;

            // Give the artisan a wallet so we can verify it is never charged.
            await Wallet.create({
                user: artisan._id,
                balance: artisanWalletBalance,
                currency: "NGN"
            });

            // The artisan's original offer is replaced by the customer's counteroffer.
            initialOffer.status = "superseded";
            await initialOffer.save();

            const customerCounteroffer = await PriceOffer.create({
                application: application._id,
                conversation: initialOffer.conversation,
                proposedBy: customer._id,
                amount: 25000,
                status: "pending",
                supersedes: initialOffer._id
            });

            application.currentOffer = customerCounteroffer._id;
            await application.save();

            // The artisan, not the customer, accepts the pending counteroffer.
            const artisanToken = generateToken(artisan._id, "artisan");

            const response = await request(app)
                .patch(`/api/applications/accept/${application._id}`)
                .set("Authorization", `Bearer ${artisanToken}`)
                .send({ confirmTravel: true });

            expect(response.status).toBe(200);

            // The customer must pay the agreed amount.
            const updatedCustomerWallet = await Wallet.findOne({
                user: customer._id
            });

            expect(updatedCustomerWallet.balance).toBe(75000);

            // The artisan must not be charged.
            const updatedArtisanWallet = await Wallet.findOne({
                user: artisan._id
            });

            expect(updatedArtisanWallet.balance).toBe(artisanWalletBalance);

            // The accepted offer must record the artisan as the responder.
            const updatedOffer = await PriceOffer.findById(
                customerCounteroffer._id
            );

            expect(updatedOffer.status).toBe("accepted");
            expect(updatedOffer.proposedBy.toString()).toBe(
                customer._id.toString()
            );
            expect(updatedOffer.respondedBy.toString()).toBe(
                artisan._id.toString()
            );

            // The application must use the customer's counteroffer amount.
            const updatedApplication = await Application.findById(
                application._id
            );

            expect(updatedApplication.status).toBe("accepted");
            expect(updatedApplication.agreedPrice).toBe(25000);
            // The artisan's application endpoint must return the accepted counteroffer.
            const applicationViewResponse = await request(app)
                .get(`/api/applications/my/${job._id}`)
                .set("Authorization", `Bearer ${artisanToken}`);

            expect(applicationViewResponse.status).toBe(200);
            expect(applicationViewResponse.body.success).toBe(true);

            const returnedApplication = applicationViewResponse.body.application;

            expect(returnedApplication.status).toBe("accepted");
            expect(returnedApplication.agreedPrice).toBe(25000);
            expect(returnedApplication.currentOffer.amount).toBe(25000);
            expect(returnedApplication.currentOffer.status).toBe("accepted");
            expect(returnedApplication.currentOffer.proposedBy._id).toBe(
                customer._id.toString()
            );

            // The job must be assigned to the artisan.
            const updatedJob = await Job.findById(job._id);

            expect(updatedJob.status).toBe("assigned");
            const artisanProfile = await ArtisanProfile.findOne({
                user: artisan._id
            });

            expect(artisanProfile).not.toBeNull();

            expect(updatedJob.assignedArtisan.toString()).toBe(
                artisanProfile._id.toString()
            );
            expect(updatedJob.agreedPrice).toBe(25000);

            // Escrow must belong to the customer and artisan.
            const escrow = await Escrow.findOne({
                job: job._id
            });

            expect(escrow).not.toBeNull();
            expect(escrow.client.toString()).toBe(customer._id.toString());
            expect(escrow.artisan.toString()).toBe(artisan._id.toString());
            expect(escrow.amount).toBe(25000);
            expect(escrow.paymentStatus).toBe("paid");
            expect(escrow.escrowStatus).toBe("HELD");

            // The financial transaction must debit the customer.
            const transaction = await Transaction.findOne({
                job: job._id
            });

            expect(transaction).not.toBeNull();
            expect(transaction.user.toString()).toBe(customer._id.toString());
            expect(transaction.amount).toBe(25000);
            expect(transaction.type).toBe("job_payment_escrow");
            expect(transaction.status).toBe("successful");

            // Platform escrow balance must reflect the counteroffer amount.
            const platformWallet = await PlatformWallet.findOne({
                key: "main"
            });

            expect(platformWallet.escrowBalance).toBe(25000);
            // Reconciliation must also confirm an artisan-accepted customer counteroffer.
            const reconciliation = await reconcileApplicationAcceptance({
                applicationId: application._id,
                clientId: customer._id
            });

            expect(reconciliation.status).toBe("confirmed");
        });
        it("should reject artisan acceptance when travel confirmation is missing", async () => {
            const { job, application, initialOffer } =
                await createTestScenario(100000);

            initialOffer.status = "superseded";
            await initialOffer.save();

            const customerCounteroffer = await PriceOffer.create({
                application: application._id,
                conversation: initialOffer.conversation,
                proposedBy: customer._id,
                amount: 25000,
                status: "pending",
                supersedes: initialOffer._id
            });

            application.currentOffer = customerCounteroffer._id;
            await application.save();

            const artisanToken = generateToken(artisan._id, "artisan");

            const response = await request(app)
                .patch(`/api/applications/accept/${application._id}`)
                .set("Authorization", `Bearer ${artisanToken}`);

            expect(response.status).toBe(400);

            const updatedJob = await Job.findById(job._id);
            expect(updatedJob.status).toBe("open");
            expect(updatedJob.assignedArtisan).toBeNull();
            expect(updatedJob.travelConfirmation).toBeNull();

            const customerWallet = await Wallet.findOne({
                user: customer._id
            });
            expect(customerWallet.balance).toBe(100000);

            expect(await Escrow.countDocuments({ job: job._id })).toBe(0);

            const updatedApplication = await Application.findById(application._id);
            expect(updatedApplication.status).toBe("negotiating");

            const updatedOffer = await PriceOffer.findById(customerCounteroffer._id);
            expect(updatedOffer.status).toBe("pending");
        });

        it("should reject artisan acceptance when travel confirmation is false", async () => {
            const { job, application, initialOffer } =
                await createTestScenario(100000);

            initialOffer.status = "superseded";
            await initialOffer.save();

            const customerCounteroffer = await PriceOffer.create({
                application: application._id,
                conversation: initialOffer.conversation,
                proposedBy: customer._id,
                amount: 25000,
                status: "pending",
                supersedes: initialOffer._id
            });

            application.currentOffer = customerCounteroffer._id;
            await application.save();

            const artisanToken = generateToken(artisan._id, "artisan");

            const response = await request(app)
                .patch(`/api/applications/accept/${application._id}`)
                .set("Authorization", `Bearer ${artisanToken}`)
                .send({ confirmTravel: false });

            expect(response.status).toBe(400);

            const updatedJob = await Job.findById(job._id);
            expect(updatedJob.status).toBe("open");
            expect(updatedJob.assignedArtisan).toBeNull();
            expect(updatedJob.travelConfirmation).toBeNull();

            const customerWallet = await Wallet.findOne({
                user: customer._id
            });
            expect(customerWallet.balance).toBe(100000);

            expect(await Escrow.countDocuments({ job: job._id })).toBe(0);

            const updatedApplication = await Application.findById(application._id);
            expect(updatedApplication.status).toBe("negotiating");

            const updatedOffer = await PriceOffer.findById(customerCounteroffer._id);
            expect(updatedOffer.status).toBe("pending");
        });
    });


    // --------------------------------------------------
    // TEST: ACCEPTANCE MUST USE THE FINAL NEGOTIATED PRICE
    // --------------------------------------------------

    describe("Negotiated price acceptance", () => {
        it("should use the final artisan offer for every financial record", async () => {
            const { job, application, initialOffer } =
                await createTestScenario(100000);

            const originalPrice = application.proposedPrice;
            const finalNegotiatedPrice = 30000;

            // Update the artisan's pending offer to the final negotiated amount.
            initialOffer.amount = finalNegotiatedPrice;
            await initialOffer.save();

            const response = await request(app)
                .patch(`/api/applications/accept/${application._id}`)
                .set("Authorization", `Bearer ${customerToken}`);

            expect(response.status).toBe(200);
            expect(response.body.data.agreedPrice).toBe(finalNegotiatedPrice);

            // Original application price must remain unchanged.
            const updatedApplication = await Application.findById(
                application._id
            );

            expect(updatedApplication.proposedPrice).toBe(originalPrice);
            expect(updatedApplication.agreedPrice).toBe(finalNegotiatedPrice);
            expect(updatedApplication.status).toBe("accepted");

            // Job must use the final negotiated price.
            const updatedJob = await Job.findById(job._id);

            expect(updatedJob.agreedPrice).toBe(finalNegotiatedPrice);

            // Customer wallet must be debited by the final price.
            const wallet = await Wallet.findOne({
                user: customer._id
            });

            expect(wallet.balance).toBe(100000 - finalNegotiatedPrice);

            // Escrow must hold the final negotiated price.
            const escrow = await Escrow.findOne({
                job: job._id
            });

            expect(escrow).not.toBeNull();
            expect(escrow.amount).toBe(finalNegotiatedPrice);
            expect(escrow.paymentStatus).toBe("paid");
            expect(escrow.escrowStatus).toBe("HELD");

            // Platform escrow balance must match.
            const platformWallet = await PlatformWallet.findOne({
                key: "main"
            });

            expect(platformWallet.escrowBalance).toBe(finalNegotiatedPrice);

            // Transaction must record the final negotiated price.
            const transaction = await Transaction.findOne({
                job: job._id
            });

            expect(transaction).not.toBeNull();
            expect(transaction.amount).toBe(finalNegotiatedPrice);
            expect(transaction.type).toBe("job_payment_escrow");
            expect(transaction.status).toBe("successful");

            // The accepted offer must be marked as accepted.
            const acceptedOffer = await PriceOffer.findById(initialOffer._id);

            expect(acceptedOffer.status).toBe("accepted");
            expect(acceptedOffer.amount).toBe(finalNegotiatedPrice);
            expect(acceptedOffer.respondedBy.toString()).toBe(
                customer._id.toString()
            );
        });
    });


    // --------------------------------------------------
    // TEST 2: INSUFFICIENT WALLET BALANCE
    // --------------------------------------------------

    describe("Insufficient wallet balance", () => {
        it("should roll back all changes when the customer cannot afford the job", async () => {
            const { job, application } =
                await createTestScenario(10000);

            const response = await request(app)
                .patch(`/api/applications/accept/${application._id}`)
                .set("Authorization", `Bearer ${customerToken}`);

            expect(response.status).toBe(400);

            // Wallet balance must remain unchanged.
            const wallet = await Wallet.findOne({
                user: customer._id
            });

            expect(wallet.balance).toBe(10000);

            // No platform escrow funds should have been added.
            const platformWallet = await PlatformWallet.findOne({
                key: "main"
            });

            if (platformWallet) {
                expect(platformWallet.escrowBalance).toBe(0);
            }

            // No escrow or transaction should have been created.
            const escrow = await Escrow.findOne({
                job: job._id
            });

            const transaction = await Transaction.findOne({
                job: job._id
            });

            expect(escrow).toBeNull();
            expect(transaction).toBeNull();

            // Job and application must remain unchanged.
            const unchangedJob = await Job.findById(job._id);

            const unchangedApplication = await Application.findById(
                application._id
            );

            expect(unchangedJob.status).toBe("open");
            expect(unchangedApplication.status).toBe("negotiating");
        });
    });

    // --------------------------------------------------
    // TEST 3: CONCURRENT APPLICATION ACCEPTANCE
    // --------------------------------------------------

    describe("Concurrent application acceptance", () => {
        it("should prevent two requests from charging the customer twice", async () => {
            const { job, application } = await createTestScenario();

            // Send two requests at almost the same time.
            const [firstResponse, secondResponse] = await Promise.all([
                request(app)
                    .patch(`/api/applications/accept/${application._id}`)
                    .set("Authorization", `Bearer ${customerToken}`),

                request(app)
                    .patch(`/api/applications/accept/${application._id}`)
                    .set("Authorization", `Bearer ${customerToken}`)
            ]);

            const responses = [firstResponse, secondResponse];

            // Exactly one request should succeed.
            const successfulResponses = responses.filter(
                response => response.status === 200
            );

            expect(successfulResponses).toHaveLength(1);

// The losing request should find that the application
// is no longer pending after the winning transaction commits.
            const rejectedResponses = responses.filter(
                response => response.status === 404
            );

            expect(rejectedResponses).toHaveLength(1);

// Verify the reason for rejection.
            expect(rejectedResponses[0].body.message).toBe(
                "Application not found or not available for acceptance."
            );

            // Customer should only be charged once.
            const wallet = await Wallet.findOne({
                user: customer._id
            });

            expect(wallet.balance).toBe(80000);

            // Platform should only receive one escrow amount.
            const platformWallet = await PlatformWallet.findOne({
                key: "main"
            });

            expect(platformWallet.escrowBalance).toBe(jobPrice);

            // There must only be one escrow record.
            const escrowRecords = await Escrow.find({
                job: job._id
            });

            expect(escrowRecords).toHaveLength(1);

            // There must only be one escrow payment transaction.
            const transactions = await Transaction.find({
                job: job._id,
                type: "job_payment_escrow"
            });

            expect(transactions).toHaveLength(1);
        });
    });

    // --------------------------------------------------
    // TEST 4: WRONG CUSTOMER
    // --------------------------------------------------

    describe("Wrong customer authorization", () => {
        it("should reject another customer from accepting the application", async () => {
            const { job, application } = await createTestScenario();

            // Create a different customer.
            const anotherCustomer = await User.create({
                fullName: "Unauthorized Customer",
                email: "unauthorized@test.com",
                password: "password123",
                role: "customer"
            });

            const anotherCustomerToken = generateToken(
                anotherCustomer._id,
                "customer"
            );

            // Give the other customer a wallet with enough money.
            await Wallet.create({
                user: anotherCustomer._id,
                balance: 100000,
                currency: "NGN"
            });

            // Attempt to accept an application for someone else's job.
            const response = await request(app)
                .patch(`/api/applications/accept/${application._id}`)
                .set("Authorization", `Bearer ${anotherCustomerToken}`);

            // The request must be rejected.
            expect(response.status).toBe(403);

            // Original customer's wallet must remain unchanged.
            const originalWallet = await Wallet.findOne({
                user: customer._id
            });

            expect(originalWallet.balance).toBe(100000);

            // Unauthorized customer's wallet must remain unchanged.
            const unauthorizedWallet = await Wallet.findOne({
                user: anotherCustomer._id
            });

            expect(unauthorizedWallet.balance).toBe(100000);

            // No platform escrow funds should be added.
            const platformWallet = await PlatformWallet.findOne({
                key: "main"
            });

            if (platformWallet) {
                expect(platformWallet.escrowBalance).toBe(0);
            }

            // No escrow or payment transaction should exist.
            const escrow = await Escrow.findOne({
                job: job._id
            });

            const transaction = await Transaction.findOne({
                job: job._id
            });

            expect(escrow).toBeNull();
            expect(transaction).toBeNull();

            // Job and application must remain unchanged.
            const unchangedJob = await Job.findById(job._id);

            const unchangedApplication = await Application.findById(
                application._id
            );

            expect(unchangedJob.status).toBe("open");
            expect(unchangedApplication.status).toBe("negotiating");
        });
    });
    describe("Transient transaction retry", () => {
        it("should retry the transaction after a transient MongoDB error", async () => {
            const { job, application } = await createTestScenario();

            // Create an error carrying MongoDB's transient transaction label.
            const transientError = new mongoose.mongo.MongoServerError({
                message: "Simulated transient transaction error"
            });

            transientError.addErrorLabel("TransientTransactionError");

            // Keep the original database operation.
            const originalFindOneAndUpdate = Wallet.findOneAndUpdate;

            // Fail the first wallet deduction attempt.
            const walletSpy = jest
                .spyOn(Wallet, "findOneAndUpdate")
                .mockImplementationOnce(async () => {
                    throw transientError;
                })
                .mockImplementation((...args) => {
                    return originalFindOneAndUpdate.apply(Wallet, args);
                });

            try {
                const response = await request(app)
                    .patch(`/api/applications/accept/${application._id}`)
                    .set("Authorization", `Bearer ${customerToken}`);

                // The transaction should recover and succeed.
                expect(response.status).toBe(200);

                // The wallet operation should have been attempted again.
                expect(walletSpy).toHaveBeenCalledTimes(2);

                // Customer must only be charged once.
                const wallet = await Wallet.findOne({
                    user: customer._id
                });

                expect(wallet.balance).toBe(80000);

                // Platform escrow balance must only increase once.
                const platformWallet = await PlatformWallet.findOne({
                    key: "main"
                });

                expect(platformWallet.escrowBalance).toBe(jobPrice);

                // Only one escrow record should exist.
                const escrowRecords = await Escrow.find({
                    job: job._id
                });

                expect(escrowRecords).toHaveLength(1);

                // Only one escrow payment transaction should exist.
                const transactions = await Transaction.find({
                    job: job._id,
                    type: "job_payment_escrow"
                });

                expect(transactions).toHaveLength(1);

            } finally {
                // Restore the original model method.
                walletSpy.mockRestore();
            }
        });
    });

    describe("Payment status reconciliation", () => {
        it("should confirm an acceptance when all payment records match", async () => {
            const { application } = await createTestScenario();

            // First, perform a real successful acceptance.
            const response = await request(app)
                .patch(`/api/applications/accept/${application._id}`)
                .set("Authorization", `Bearer ${customerToken}`);

            expect(response.status).toBe(200);

            // Now reconcile the committed records.
            const result = await reconcileApplicationAcceptance({
                applicationId: application._id,
                clientId: customer._id
            });

            expect(result.status).toBe("confirmed");
            expect(result.applicationId.toString()).toBe(
                application._id.toString()
            );
            expect(result.amount).toBe(jobPrice);
            expect(result.escrowReference).toBeTruthy();
        });

        it("should return unresolved when the application does not exist", async () => {
            await createTestScenario();

            const result = await reconcileApplicationAcceptance({
                applicationId: new mongoose.Types.ObjectId(),
                clientId: customer._id
            });

            expect(result).toEqual({
                status: "unresolved",
                reason: "Application not found."
            });
        });
    });
    describe("Application payment status endpoint", () => {

        it("should confirm payment when the application has been accepted and escrow is funded", async () => {
            const { application } = await createTestScenario();

            // Step 1: Accept the application and fund escrow.
            const acceptResponse = await request(app)
                .patch(`/api/applications/accept/${application._id}`)
                .set("Authorization", `Bearer ${customerToken}`);

            expect(acceptResponse.status).toBe(200);

            // Step 2: Check the payment status.
            const response = await request(app)
                .get(`/api/applications/${application._id}/payment-status`)
                .set("Authorization", `Bearer ${customerToken}`);

            // Step 3: Verify the payment status response.
            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.paymentStatus).toBe("confirmed");

            expect(response.body.data.applicationId.toString()).toBe(
                application._id.toString()
            );

            expect(response.body.data.escrowReference).toBeDefined();
        });

        it("should reject another customer from viewing the payment status", async () => {
            const { application } = await createTestScenario();

            // Accept the application using the legitimate customer.
            const acceptResponse = await request(app)
                .patch(`/api/applications/accept/${application._id}`)
                .set("Authorization", `Bearer ${customerToken}`);

            expect(acceptResponse.status).toBe(200);

            // Create another customer.
            const anotherCustomer = await User.create({
                fullName: "Unauthorized Customer",
                email: "unauthorized@test.com",
                password: "password123",
                role: "customer"
            });

            const anotherCustomerToken = generateToken(
                anotherCustomer._id,
                "customer"
            );

            // Attempt to view someone else's payment status.
            const response = await request(app)
                .get(`/api/applications/${application._id}/payment-status`)
                .set("Authorization", `Bearer ${anotherCustomerToken}`);

            expect(response.status).toBe(403);
            expect(response.body.success).toBe(false);
            expect(response.body.message).toBe(
                "You do not have permission to view this payment status."
            );
        });
        it("should reject an invalid application ID", async () => {
            await createTestScenario();

            const response = await request(app)
                .get("/api/applications/invalid-id/payment-status")
                .set("Authorization", `Bearer ${customerToken}`);

            expect(response.status).toBe(400);
            expect(response.body.success).toBe(false);
            expect(response.body.message).toBe("Invalid application ID.");
        });
        it("should return 404 when the application does not exist", async () => {
            await createTestScenario();

            const missingApplicationId = new mongoose.Types.ObjectId();

            const response = await request(app)
                .get(`/api/applications/${missingApplicationId}/payment-status`)
                .set("Authorization", `Bearer ${customerToken}`);

            expect(response.status).toBe(404);
            expect(response.body.success).toBe(false);
            expect(response.body.message).toBe("Application not found.");
        });
        it("should return unknown when payment cannot be confirmed", async () => {
            const { application } = await createTestScenario();

            const response = await request(app)
                .get(`/api/applications/${application._id}/payment-status`)
                .set("Authorization", `Bearer ${customerToken}`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);
            expect(response.body.paymentStatus).toBe("unknown");
            expect(response.body.data).toBeUndefined();
        });
    });
    describe("Unknown transaction commit result", () => {
        it("should reconcile and return success when the transaction committed", async () => {
            const { job, application } = await createTestScenario();

            // Keep the original MongoDB session method.
            const originalStartSession = mongoose.startSession;

            // Simulate an uncertain commit result after a real commit.
            const sessionSpy = jest
                .spyOn(mongoose, "startSession")
                .mockImplementation(async (...args) => {
                    const session = await originalStartSession.apply(
                        mongoose,
                        args
                    );

                    const originalWithTransaction =
                        session.withTransaction.bind(session);

                    session.withTransaction = async (...transactionArgs) => {
                        // Run and commit the real transaction first.
                        const result = await originalWithTransaction(
                            ...transactionArgs
                        );

                        // Then simulate MongoDB reporting an uncertain outcome.
                        const unknownCommitError =
                            new mongoose.mongo.MongoServerError({
                                message: "Simulated unknown commit result"
                            });

                        unknownCommitError.addErrorLabel(
                            "UnknownTransactionCommitResult"
                        );

                        throw unknownCommitError;
                    };

                    return session;
                });

            try {
                const response = await request(app)
                    .patch(`/api/applications/accept/${application._id}`)
                    .set("Authorization", `Bearer ${customerToken}`);

                // Reconciliation should confirm the committed transaction.
                expect(response.status).toBe(200);
                expect(response.body.success).toBe(true);
                expect(response.body.data.escrowReference).toBeTruthy();

                // The customer must only be charged once.
                const wallet = await Wallet.findOne({
                    user: customer._id
                });

                expect(wallet.balance).toBe(80000);

                // Exactly one escrow record should exist.
                const escrowRecords = await Escrow.find({
                    job: job._id
                });

                expect(escrowRecords).toHaveLength(1);

                // Exactly one payment transaction should exist.
                const transactions = await Transaction.find({
                    job: job._id,
                    type: "job_payment_escrow"
                });

                expect(transactions).toHaveLength(1);

            } finally {
                // Restore the original session method.
                sessionSpy.mockRestore();
            }
        });
    });

    describe("Application rejection lifecycle", () => {

        it("should reject a negotiating application, close its conversation, and reject its pending offer", async () => {

            // 1. Create a complete negotiation scenario.
            const {
                application,
                conversation,
                initialOffer
            } = await createTestScenario();

            // 2. Use the artisan variable already declared
            //    in the outer describe block.
            const artisanToken = generateToken(
                artisan._id,
                "artisan"
            );

            // 3. Customer rejects the application.
            const response = await request(app)
                .patch(`/api/applications/${application._id}/reject`)
                .set("Authorization", `Bearer ${customerToken}`);

            expect(response.status).toBe(200);
            expect(response.body.success).toBe(true);


            // 4. Verify application status.
            const updatedApplication = await Application.findById(
                application._id
            );

            expect(updatedApplication).not.toBeNull();
            expect(updatedApplication.status).toBe("rejected");


            // 5. Verify conversation is closed.
            const updatedConversation = await Conversation.findById(
                conversation._id
            );

            expect(updatedConversation).not.toBeNull();
            expect(updatedConversation.isClosed).toBe(true);


            // 6. Verify pending offer is rejected.
            const updatedOffer = await PriceOffer.findById(
                initialOffer._id
            );

            expect(updatedOffer).not.toBeNull();
            expect(updatedOffer.status).toBe("rejected");

            expect(updatedOffer.respondedBy.toString()).toBe(
                customer._id.toString()
            );
            // 7. Verify the artisan received an application rejection notification.
            const rejectionNotification = await Notification.findOne({
                user: artisan._id,
                sender: customer._id,
                type: "APPLICATION_REJECTED",
                job: application.job
            });

            expect(rejectionNotification).not.toBeNull();
            expect(rejectionNotification.title).toBe("Application Rejected");
            expect(rejectionNotification.message).toBe(
                'Your application for "Repair electrical wiring" was rejected.'
            );
            expect(rejectionNotification.isRead).toBe(false);


            // 7. Verify artisan cannot send messages anymore.
            const messageResponse = await request(app)
                .post(
                    `/api/chat/conversations/${conversation._id}/messages`
                )
                .set("Authorization", `Bearer ${artisanToken}`)
                .send({
                    text: "Can we continue negotiating?"
                });

            expect(messageResponse.status).toBe(400);
        });

    });
});