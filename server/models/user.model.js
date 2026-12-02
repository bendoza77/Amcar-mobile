const mongoose = require("mongoose");

const userSchema = new mongoose.Schema({
    fullname: {
        type: String,
        trim: true,
        default: null
    },

    // Both a sign-in identity and an editable profile field. It counts as
    // the identity once `emailVerified` is true, or on an account with no
    // other way in; an unverified address on an account that signs in by
    // phone or Google is a claim, released when its real owner proves it
    // (utils/accountMatch.util.js). Unique per role: one address, at most
    // one driver account and one autoservice-owner account.
    email: {
        type: String,
        trim: true,
        lowercase: true,
        default: null
    },

    avatar: {
        type: String,
        default: "https://www.gravatar.com/avatar/00000000000000000000000000000000?d=mp&f=y"
    },

    // Free-text contact number the user can edit from their profile. It
    // is NOT an identity: it is unvalidated, may be a landline, and two
    // accounts can legitimately carry the same one. Phone sign-in never
    // finds an account by it (utils/accountLookup.util.js).
    phone: {
        type: String,
        trim: true,
        default: null
    },

    // The number proven by an SMS verification, in canonical E.164. This
    // one IS an identity and carries the unique index below. Kept
    // separate from `phone` on purpose — putting the constraint on the
    // editable field would both break profile edits and require a
    // dedupe migration of existing data.
    phoneE164: {
        type: String,
        trim: true,
        default: null
    },

    provider: {
        type: String,
        default: null
    },

    // "client" = driver, "mechanic" = autoservice owner, "admin" = staff.
    // Chosen at sign-up and never changed by signing in: picking the other
    // role creates a SEPARATE account (see utils/roles.util.js).
    role: {
        type: String,
        enum: ["client", "mechanic", "admin"],
        default: "client"
    },

    // Google's `sub` is a ~21-digit numeric string — far beyond
    // Number.MAX_SAFE_INTEGER, so it must be stored as a string.
    providerId: {
        type: String,
        default: null
    },

    // LEGACY — no longer written. Email sign-in codes live in the
    // emailcodes collection (models/emailCode.model.js) so that asking for
    // a code no longer creates a user. Kept declared so old values can be
    // cleared (the next sign-in does it, as does scripts/cleanupUsers.js).
    otpCode: {
        type: Number,
        default: null,
    },

    otpCodeExpires: {
        type: Date,
        default: null
    },

    otpAttempts: {
        type: Number,
        default: 0
    },

    emailVerified: {
        type: Boolean,
        default: false
    },

    phoneVerified: {
        type: Boolean,
        default: false
    },

    // When the SMS verification succeeded. Null for accounts that have
    // never completed one.
    phoneVerifiedAt: {
        type: Date,
        default: null
    },

    // Expo push token — set from the app after the user grants
    // notification permission.
    expoPushToken: {
        type: String,
        default: null
    },

    favorites: [
        {
            type: mongoose.Types.ObjectId,
            ref: "Mechanic"
        }
    ]


}, { timestamps: true, collection: "users" })

// Partial: enforce uniqueness only when the field holds a real value —
// fields default to null here, and unlike `sparse`, a partial index
// also skips nulls, so many users without email/provider can coexist.
//
// Every sign-in identity is unique PER ROLE: one person can hold a driver
// ("client") account and a separate autoservice-owner ("mechanic") account
// with the same email, the same verified phone or the same Google account.
// The role picked on the sign-in screen chooses which (utils/roles.util.js);
// the website applies the same rule. Builds of the app from before the
// role picker send no role and keep the OLDEST account for the identity.
//
// Mongoose creates these on boot but never drops the old single-identity
// indexes they replace — run `npm run migrate:role-indexes -- --apply`
// once (scripts/roleScopedIdentityIndexes.js), or the second account of
// an identity is still rejected as a duplicate.
userSchema.index(
    { email: 1, role: 1 },
    { unique: true, partialFilterExpression: { email: { $type: "string" } } }
);
userSchema.index(
    { provider: 1, providerId: 1, role: 1 },
    { unique: true, partialFilterExpression: { providerId: { $type: "string" } } }
);
// A verified phone number identifies exactly one account per role.
userSchema.index(
    { phoneE164: 1, role: 1 },
    { unique: true, partialFilterExpression: { phoneE164: { $type: "string" } } }
);
// Push fan-out (new mechanic / SOS) queries by token presence — without
// this partial index that's a full collection scan per notification.
userSchema.index(
    { expoPushToken: 1 },
    { partialFilterExpression: { expoPushToken: { $type: "string" } } }
);

const User = mongoose.model("User", userSchema);

module.exports = User;