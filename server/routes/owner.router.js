const express = require("express");
const protect = require("../middlewares/protect.middleware");
const ownerOnly = require("../middlewares/owner.middleware");
const {
    listMine,
    getMine,
    createMine,
    updateMine,
    deleteMine
} = require("../controllers/owner.controller");

/**
 * /api/v1/owner — an autoservice owner's own autoservices and their view
 * counts. Every handler is scoped to req.user (owner.controller.js).
 * Create and update carry base64 photos, so app.js lists them among the
 * big-body routes.
 */
const router = express.Router();

router.use(protect, ownerOnly);

router.get("/autoservices", listMine);
router.post("/autoservices", createMine);
router.get("/autoservices/:id", getMine);
router.put("/autoservices/:id", updateMine);
router.delete("/autoservices/:id", deleteMine);

module.exports = router;
