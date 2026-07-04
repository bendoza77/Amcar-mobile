const express = require("express");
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

const router = express.Router();

router.get("/", getMechanics);
router.get("/:id", getMechanic);
router.post("/:id/reviews", protect, addReview);
router.patch("/:id/reviews/:reviewId", protect, updateReview);
router.delete("/:id/reviews/:reviewId", protect, deleteReview);

// Admin panel CRUD
router.post("/", protect, adminOnly, createMechanic);
router.patch("/:id", protect, adminOnly, updateMechanic);
router.delete("/:id", protect, adminOnly, deleteMechanic);

module.exports = router;
