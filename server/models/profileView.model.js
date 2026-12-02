const mongoose = require("mongoose");

/**
 * ProfileView — one row per (autoservice, device) that has opened the
 * autoservice's profile. The owner's "My autoservices" screen shows the row
 * count, so a device that comes back, refreshes, or opens the profile from
 * the map AND from its own page still counts once.
 *
 * The SAME `profileviews` collection the website writes (its
 * models/ProfileView.js), with the same fields and the same indexes —
 * declared identically, so whichever server builds them first, the other's
 * build is a no-op. A view from the app carries `source: "app"`.
 *
 *   device — SHA-256 of the random id the device keeps (the raw id is never
 *            stored). The unique index makes "one device, one view" a
 *            database guarantee, race-proof.
 *   fp     — SHA-256 of IP + User-Agent: a device that wipes its storage
 *            and gets a new id is not counted twice in the same 24 h.
 */
const profileViewSchema = new mongoose.Schema(
    {
        mechanic: { type: mongoose.Schema.Types.ObjectId, ref: "Mechanic", required: true },
        device: { type: String, required: true },
        fp: { type: String, required: true },
        source: { type: String, enum: ["web", "app"], default: "web" }
    },
    {
        collection: "profileviews",
        versionKey: false,
        timestamps: { createdAt: true, updatedAt: false }
    }
);

profileViewSchema.index({ mechanic: 1, device: 1 }, { unique: true });
profileViewSchema.index({ mechanic: 1, fp: 1, createdAt: -1 });
profileViewSchema.index({ mechanic: 1, createdAt: -1 });

module.exports = mongoose.model("ProfileView", profileViewSchema);
