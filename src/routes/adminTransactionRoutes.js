
const express = require("express");
const router = express.Router();
const {
    getAllTransactions,
    getWithdrawalTransactions,
    reconcileWithdrawal
} = require("../controllers/adminTransactionController");

const {
    protectAdmin,
    restrictTo
} = require("../middleware/adminAuth");

router.use(protectAdmin);

router.get("/withdrawals", getWithdrawalTransactions);

router.get("/", getAllTransactions);

router.post(
    "/withdrawals/:reference/reconcile",
    restrictTo("super_admin"),
    reconcileWithdrawal
);

module.exports = router;
