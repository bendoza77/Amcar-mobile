const User = require("../models/user.model");
const { emailOwnership } = require("./accountMatch.util");

/**
 * Find-or-create for each proven identity. The rules for WHICH account
 * live in accountMatch.util.js; this module applies them to documents and
 * absorbs the races.
 *
 * Every create here can lose a race to an identical request — a double tap
 * on "Verify" sends two — and the unique indexes on `email` and
 * `phoneE164` are what make the loser fail instead of writing a second
 * account. The loser then reads the winner back, so both requests sign
 * into the same, single account.
 */

/**
 * The account a person who has just PROVED `email` signs into, or null
 * when they should get a new one. An unproven claim on an account that
 * signs in some other way is taken off that account on the way past (see
 * emailOwnership), which is also what frees the unique index for the
 * account about to be created.
 *
 * @param {string} email normalized
 * @returns {Promise<object|null>}
 */
const claimEmailAccount = async (email) => {
    const user = await User.findOne({ email });
    const verdict = emailOwnership(user);
    if (verdict === "signIn") return user;
    if (verdict === "release") {
        // Conditional on the claim still being unverified, so a
        // verification that lands in between is not undone.
        await User.updateOne(
            { _id: user._id, email, emailVerified: { $ne: true } },
            { $set: { email: null } }
        );
        console.warn(`[auth] released an unverified email claim from account ${user._id}`);
    }
    return null;
};

/**
 * Signs a proven email address into its account, creating the account
 * when there is none. Called only after the emailed code checked out.
 *
 * @param {string} email normalized
 * @returns {Promise<object>} the user document, saved
 */
const findOrCreateEmailAccount = async (email) => {
    let user = await claimEmailAccount(email);

    if (!user) {
        try {
            user = await User.create({ email, emailVerified: true, provider: "email" });
        } catch (err) {
            if (err.code !== 11000) throw err;
            user = await User.findOne({ email });
            if (!user) throw err;
        }
    }

    if (user.emailVerified !== true) user.emailVerified = true;
    if (!user.provider) user.provider = "email";
    // Codes live in the emailcodes collection now; clear any the old flow
    // left on the account.
    if (user.otpCode != null) {
        user.otpCode = null;
        user.otpCodeExpires = null;
        user.otpAttempts = 0;
    }
    if (user.isModified()) await user.save();
    return user;
};

/**
 * The account a proven Georgian mobile number signs into, or null.
 *
 * Only phone IDENTITIES count: the verified `phoneE164`, or an account
 * from the legacy Firebase phone sign-in, which kept the number it signed
 * in with only in `phone`. A number typed into some other account's
 * profile is contact information, not a way into that account.
 *
 * @param {string} phoneE164 "+9955XXXXXXXX"
 * @returns {Promise<object|null>}
 */
const findPhoneAccount = async (phoneE164) => {
    const user = await User.findOne({ phoneE164 });
    if (user) return user;
    return User.findOne({ provider: "phone", phoneE164: null, phone: phoneE164 }).sort({
        createdAt: 1
    });
};

module.exports = {
    claimEmailAccount,
    findOrCreateEmailAccount,
    findPhoneAccount
};
