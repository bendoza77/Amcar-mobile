const express = require("express");
const rateLimit = require("express-rate-limit");
const protect = require("../middlewares/protect.middleware");
const adminOnly = require("../middlewares/admin.middleware");
const {
    getMechanics,
    getMechanic,
    createMechanic,
    updateMechanic,
    deleteMechanic,
    addReview,
    updateReview,
    deleteReview
} = require("../controllers/mechanic.controller");
const { recordView } = require("../controllers/view.controller");

const router = express.Router();

router.get("/", getMechanics);
router.get("/:id", getMechanic);

// Unique-device profile views, shown to the autoservice's owner. Public —
// a signed-out visitor's view counts too — and generous, because a person
// browses many profiles; the per-device dedupe is what keeps it honest.
const viewLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: "draft-7",
    legacyHeaders: false
});
router.post("/:id/view", viewLimiter, recordView);
router.post("/:id/reviews", protect, addReview);
router.patch("/:id/reviews/:reviewId", protect, updateReview);
router.delete("/:id/reviews/:reviewId", protect, deleteReview);

// Admin panel CRUD
router.post("/", protect, adminOnly, createMechanic);
router.patch("/:id", protect, adminOnly, updateMechanic);
router.delete("/:id", protect, adminOnly, deleteMechanic);

module.exports = router;
