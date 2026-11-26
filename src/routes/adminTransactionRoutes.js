
const express = require("express");
const router = express.Router();

const {
    getAllTransactions,
    getWithdrawalTransactions
} = require("../controllers/adminTransactionController");

const { protectAdmin } = require("../middleware/adminAuth");

router.use(protectAdmin);

router.get("/withdrawals", getWithdrawalTransactions);
router.get("/", getAllTransactions);

module.exports = router;
