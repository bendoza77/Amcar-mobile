/**
 * Which account a freshly proven identity signs into: the pure rules.
 *
 * An account is reached by one of three PROVEN identities: an email
 * address that passed an emailed code (or that Google vouched for), a
 * phone number that passed an SMS code (`phoneE164`), or a Google account
 * (`provider: "google"` + `providerId`). They are separate on purpose:
 * signing in by email finds the account that email belongs to, signing in
 * by phone finds the account that number belongs to, and neither one ever
 * lands in the other's account just because the same person typed the
 * other value into their profile.
 *
 * That last clause is the point. `email` and `phone` are also editable,
 * UNVERIFIED profile fields, and treating what someone typed there as an
 * identity let one person sign another into their account: put a stranger's
 * number in your profile and the stranger's next phone sign-in became yours.
 *
 * No database access here, so tests/accountMatch.test.js runs it under
 * plain Node. utils/accountLookup.util.js applies it to real documents.
 */

/**
 * Lowercased, trimmed address, or "" for anything that is not a string —
 * objects in JSON bodies must never become query operators.
 *
 * @param {unknown} value
 * @returns {string}
 */
const normalizeEmail = (value) => (typeof value === "string" ? value.trim().toLowerCase() : "");

/**
 * Whether the account can be signed into some way OTHER than its email.
 *
 * @param {object|null|undefined} user
 * @returns {boolean}
 */
const hasOtherSignIn = (user) => {
    if (!user) return false;
    if (user.phoneE164) return true;
    // Accounts from the legacy Firebase phone sign-in carry their number
    // only in `phone`, but they sign in by it all the same.
    if (user.provider === "phone") return true;
    return Boolean(user.provider === "google" && user.providerId);
};

/**
 * Someone has just PROVED they own an email address, and `user` is the
 * account currently holding it. What do they get?
 *
 *   "signIn"  the account is theirs: the address was verified on it, or
 *             it has no other way in (an email-only account, or a sign-up
 *             that never finished), so the address IS its identity.
 *   "release" the address is an unproven claim typed into the profile of
 *             an account that signs in some other way. The prover must
 *             not land in it; the claim comes off that account and they
 *             get an account of their own.
 *   "none"    nobody holds the address.
 *
 * @param {object|null|undefined} user
 * @returns {"signIn"|"release"|"none"}
 */
const emailOwnership = (user) => {
    if (!user) return "none";
    if (user.emailVerified === true) return "signIn";
    return hasOtherSignIn(user) ? "release" : "signIn";
};

/**
 * A row left by the old email flow, which created the user when the code
 * was REQUESTED: an address and nothing else. Never verified, no name, no
 * sign-in method, nothing saved. Deleting one loses nothing — if its owner
 * ever does sign in, they get a fresh account exactly as they would have.
 *
 * Deliberately narrow. Anything with a provider set finished a sign-in at
 * some point and is left alone, named or not.
 *
 * @param {object|null|undefined} user
 * @returns {boolean}
 */
const isAbandonedSignup = (user) =>
    Boolean(user) &&
    !user.fullname &&
    !user.provider &&
    !user.providerId &&
    !user.phoneE164 &&
    user.emailVerified !== true &&
    user.phoneVerified !== true &&
    (user.role || "client") === "client" &&
    !(Array.isArray(user.favorites) && user.favorites.length > 0) &&
    !user.expoPushToken;

module.exports = {
    normalizeEmail,
    hasOtherSignIn,
    emailOwnership,
    isAbandonedSignup
};
