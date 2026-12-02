/**
 * Account roles, and which accounts a sign-in may land in.
 *
 *   "client"   — a driver: finds autoservices, saves them, writes reviews.
 *   "mechanic" — an autoservice OWNER: manages their own autoservices and
 *                sees their view counts; cannot review anyone.
 *   "admin"    — Amcar staff. Lives on the driver side (an admin is a
 *                promoted client account; see protect.middleware.js).
 *
 * One email or phone can hold TWO accounts: a driver account and a separate
 * owner account. The unique indexes are identity + role (see
 * models/user.model.js and scripts/roleScopedIdentityIndexes.js), and the
 * role the person picks on the sign-in screen decides which one they get.
 * The website applies exactly the same scopes (its utils/verify.js
 * roleFilter), so both clients agree on which account an identity reaches.
 *
 * No database access here: tests/roles.test.js runs it under plain Node.
 */

const OWNER_ROLE = "mechanic";
const CLIENT_ROLE = "client";

/**
 * The role a sign-in request asked for.
 *
 * Returns null when the request did not say: builds of the app from before
 * the role picker send nothing, and they must keep signing into the account
 * they always have (the oldest one for the identity), whatever its role.
 * Accepts the website's word for an owner ("owner") as well as the stored
 * one. Anything else that is present but unrecognised is a client — never
 * an owner, and never an admin: admin is granted, not chosen.
 *
 * @param {unknown} raw
 * @returns {"client"|"mechanic"|null}
 */
const normalizeRole = (raw) => {
    if (raw === undefined || raw === null || raw === "") return null;
    if (typeof raw !== "string") return CLIENT_ROLE;
    const value = raw.trim().toLowerCase();
    if (value === OWNER_ROLE || value === "owner") return OWNER_ROLE;
    return CLIENT_ROLE;
};

/**
 * The Mongo filter that keeps a lookup inside one side of the account
 * split. `null` (an old build that sent no role) is unscoped.
 *
 * The driver side deliberately includes admins and documents written
 * before `role` existed ($in with null also matches a missing field).
 *
 * @param {"client"|"mechanic"|null} role
 * @returns {object}
 */
const roleScope = (role) => {
    if (role === OWNER_ROLE) return { role: OWNER_ROLE };
    if (role === CLIENT_ROLE) return { role: { $in: [CLIENT_ROLE, "admin", null] } };
    return {};
};

/**
 * The role to WRITE on a brand-new account. An unscoped (legacy) sign-in
 * creates a client, which is what it always did.
 *
 * @param {"client"|"mechanic"|null} role
 * @returns {"client"|"mechanic"}
 */
const roleForNewAccount = (role) => (role === OWNER_ROLE ? OWNER_ROLE : CLIENT_ROLE);

/** Autoservice owners (and admins, who can do anything an owner can). */
const isOwnerRole = (role) => role === OWNER_ROLE || role === "admin";

/**
 * Who may write a review. Owners may not — not even of someone else's
 * autoservice — so a shop cannot pad its own rating or sink a competitor's.
 */
const canReview = (role) => role !== OWNER_ROLE;

/**
 * Whether an account may be promoted to admin by ADMIN_EMAILS. Only the
 * driver-side account: promoting an owner account would silently strip its
 * autoservice tools, and with one email allowed per role it would also
 * collide with the driver account's own admin promotion on the
 * email + role unique index.
 */
const isPromotableToAdmin = (role) => role === CLIENT_ROLE || role == null;

module.exports = {
    OWNER_ROLE,
    CLIENT_ROLE,
    normalizeRole,
    roleScope,
    roleForNewAccount,
    isOwnerRole,
    canReview,
    isPromotableToAdmin
};
