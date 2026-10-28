/**
 * Removes the junk the old email sign-in left in the users collection.
 *
 *   node scripts/cleanupUsers.js           report only — changes nothing
 *   node scripts/cleanupUsers.js --apply   do it
 *
 * Until the emailcodes collection existed, ASKING for an email code created
 * a user, so every mistyped address and every sign-in that was abandoned
 * before the code was entered left a row behind: an address and nothing
 * else. This deletes those rows (see isAbandonedSignup for the exact test:
 * no name, no provider, nothing verified, nothing saved) and also clears
 * the leftover code fields from real accounts, which nothing reads any more.
 *
 * Safe to run more than once. A row that any review or SOS request points
 * at is never deleted, whatever it looks like, and the delete re-checks
 * every condition in the same operation so a sign-in that completes while
 * this runs is not caught by it. Personal data is masked in the output.
 */
require("dotenv").config();
const mongoose = require("mongoose");

const connectDB = require("../configs/db.config");
const User = require("../models/user.model");
const Mechanic = require("../models/mechanic.model");
const SosRequest = require("../models/sos.model");
const { isAbandonedSignup } = require("../utils/accountMatch.util");

const APPLY = process.argv.includes("--apply");

const maskEmail = (email) => {
    if (!email) return null;
    const [local, domain] = String(email).split("@");
    return `${local.slice(0, 2)}***@${domain || "?"}`;
};

// The database-side half of isAbandonedSignup, so the delete can never
// reach further than the pure check approved even if a document changes
// between the read and the write.
const ABANDONED_FILTER = {
    $and: [
        { $or: [{ fullname: null }, { fullname: "" }] },
        { provider: null },
        { providerId: null },
        { phoneE164: null },
        { emailVerified: { $ne: true } },
        { phoneVerified: { $ne: true } },
        { role: { $in: ["client", null] } },
        { $or: [{ favorites: { $exists: false } }, { favorites: { $size: 0 } }] },
        { expoPushToken: null }
    ]
};

const referencedUserIds = async () => {
    const ids = new Set();
    const reviewers = await Mechanic.distinct("comments.user");
    const requesters = await SosRequest.distinct("user");
    const responders = await SosRequest.distinct("responder.user");
    for (const id of [...reviewers, ...requesters, ...responders]) {
        if (id) ids.add(String(id));
    }
    return ids;
};

const run = async () => {
    await connectDB();

    const referenced = await referencedUserIds();
    const candidates = (await User.find(ABANDONED_FILTER).lean()).filter(
        (u) => isAbandonedSignup(u) && !referenced.has(String(u._id))
    );

    console.log(`\nAbandoned sign-ups to delete: ${candidates.length}`);
    if (candidates.length) {
        console.table(
            candidates.map((u) => ({
                id: String(u._id),
                email: maskEmail(u.email),
                created: u.createdAt ? u.createdAt.toISOString().slice(0, 16) : null
            }))
        );
    }

    const staleCodes = await User.countDocuments({
        otpCode: { $ne: null },
        _id: { $nin: candidates.map((u) => u._id) }
    });
    console.log(`Real accounts holding an old, unused sign-in code: ${staleCodes}`);

    if (!APPLY) {
        console.log("\nReport only. Nothing was changed. Run with --apply to do it.");
        return;
    }

    const deleted = await User.deleteMany({
        _id: { $in: candidates.map((u) => u._id) },
        ...ABANDONED_FILTER
    });
    const cleared = await User.updateMany(
        { otpCode: { $ne: null } },
        { $set: { otpCode: null, otpCodeExpires: null, otpAttempts: 0 } }
    );
    console.log(`\nDeleted ${deleted.deletedCount} abandoned sign-ups.`);
    console.log(`Cleared old codes from ${cleared.modifiedCount} accounts.`);
};

run()
    .catch((err) => {
        console.error("Cleanup failed:", err.message);
        process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
