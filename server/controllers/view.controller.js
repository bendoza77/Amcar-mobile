const crypto = require("crypto");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const Mechanic = require("../models/mechanic.model");
const ProfileView = require("../models/profileView.model");

/**
 * POST /mechanics/:id/view  { deviceId }
 *
 * Records that a device opened an autoservice's profile, for the owner's
 * view count. The same rules as the website's controllers/viewController.js
 * and the same `profileviews` collection, so a view from the app and a view
 * from the website add up to one number:
 *
 *   - counted once per device, ever (unique mechanic + device index);
 *   - a device that wiped its storage and came back under a new id is not
 *     counted again within 24 h from the same IP + User-Agent;
 *   - the autoservice's own owner looking at their own profile is not
 *     counted, nor are crawlers or malformed ids.
 *
 * Always answers 204: the app has nothing to do with the result, and a
 * uniform answer reveals nothing about what was counted.
 *
 * Hashing salt: VIEW_HASH_SALT, else JWT_SECRET — the website uses
 * VIEW_HASH_SALT, else its USER_JWT_SECRET / JWT_SECRET, which is set to
 * this server's JWT_SECRET. Keep them equal so the 24 h twin check works
 * across the two clients.
 */
const DEVICE_RE = /^[A-Za-z0-9-]{16,64}$/;
const BOT_RE = /bot|crawl|spider|slurp|preview|lighthouse|headless|pingdom|uptime|monitor|curl|wget|python|axios|node-fetch|go-http/i;
const FP_WINDOW_MS = 24 * 60 * 60 * 1000;

const salt = () => process.env.VIEW_HASH_SALT || process.env.JWT_SECRET || "amcar-views";
const sha = (value) => crypto.createHash("sha256").update(`${salt()}|${value}`).digest("hex");

/** The signed-in viewer's id, or null — this route does not require auth. */
const viewerId = (req) => {
    const header = req.headers.authorization || "";
    if (!header.startsWith("Bearer ")) return null;
    try {
        return jwt.verify(header.slice(7), process.env.JWT_SECRET)?.id ?? null;
    } catch {
        return null;
    }
};

const recordView = async (req, res) => {
    try {
        const { id } = req.params;
        const deviceId = String(req.body?.deviceId || "");
        const ua = String(req.get("user-agent") || "");
        if (!mongoose.isValidObjectId(id) || !DEVICE_RE.test(deviceId) || !ua || BOT_RE.test(ua)) {
            return res.status(204).end();
        }

        const mechanic = await Mechanic.findById(id).select("owner").lean();
        if (!mechanic) return res.status(204).end();

        const viewer = viewerId(req);
        if (mechanic.owner && viewer && String(viewer) === String(mechanic.owner)) {
            return res.status(204).end();
        }

        const device = sha(`d:${deviceId}`);
        const fp = sha(`f:${req.ip}|${ua}`);

        const recentTwin = await ProfileView.exists({
            mechanic: mechanic._id,
            fp,
            device: { $ne: device },
            createdAt: { $gte: new Date(Date.now() - FP_WINDOW_MS) }
        });
        if (recentTwin) return res.status(204).end();

        // Upsert on the unique (mechanic, device) index — a repeat view is a
        // no-op, and two simultaneous first views write one row.
        await ProfileView.updateOne(
            { mechanic: mechanic._id, device },
            { $setOnInsert: { fp, source: "app" } },
            { upsert: true }
        ).catch((err) => {
            if (err.code !== 11000) throw err;
        });

        return res.status(204).end();
    } catch (err) {
        console.error("recordView error:", err.message);
        return res.status(204).end();
    }
};

module.exports = { recordView };
