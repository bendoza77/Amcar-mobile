const User = require("../models/user.model");
const { emailOwnership } = require("./accountMatch.util");
const { roleScope, roleForNewAccount } = require("./roles.util");

/**
 * Find-or-create for each proven identity. The rules for WHICH account
 * live in accountMatch.util.js and roles.util.js; this module applies them
 * to documents and absorbs the races.
 *
 * Accounts are per ROLE: one email / phone can hold a driver ("client")
 * account and a separate autoservice-owner ("mechanic") account. Every
 * lookup takes the role the person picked on the sign-in screen and stays
 * inside it (roleScope). `role === null` is an app build from before the
 * picker: it is unscoped and takes the OLDEST account for the identity,
 * which is the one it has always signed into.
 *
 * Every create here can lose a race to an identical request — a double tap
 * on "Verify" sends two — and the unique (identity + role) indexes are what
 * make the loser fail instead of writing a second account. The loser then
 * reads the winner back, so both requests sign into the same account.
 */

/**
 * The account a person who has just PROVED `email` signs into, or null
 * when they should get a new one. An unproven claim on an account of the
 * same role that signs in some other way is taken off that account on the
 * way past (see emailOwnership), which is also what frees the unique index
 * for the account about to be created. Accounts of the other role are left
 * alone — they don't collide.
 *
 * @param {string} email normalized
 * @param {"client"|"mechanic"|null} [role]
 * @returns {Promise<object|null>}
 */
const claimEmailAccount = async (email, role = null) => {
    const user = await User.findOne({ email, ...roleScope(role) }).sort({ createdAt: 1 });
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
 * Signs a proven email address into its account of the chosen role,
 * creating the account when there is none. Called only after the emailed
 * code checked out.
 *
 * @param {string} email normalized
 * @param {"client"|"mechanic"|null} [role]
 * @returns {Promise<object>} the user document, saved
 */
const findOrCreateEmailAccount = async (email, role = null) => {
    let user = await claimEmailAccount(email, role);

    if (!user) {
        try {
            user = await User.create({
                email,
                emailVerified: true,
                provider: "email",
                role: roleForNewAccount(role)
            });
        } catch (err) {
            if (err.code !== 11000) throw err;
            user = await User.findOne({ email, ...roleScope(role) }).sort({ createdAt: 1 });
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
 * The account of the chosen role a proven Georgian mobile number signs
 * into, or null.
 *
 * Only phone IDENTITIES count: the verified `phoneE164`, or an account
 * from the legacy Firebase phone sign-in, which kept the number it signed
 * in with only in `phone`. A number typed into some other account's
 * profile is contact information, not a way into that account.
 *
 * @param {string} phoneE164 "+9955XXXXXXXX"
 * @param {"client"|"mechanic"|null} [role]
 * @returns {Promise<object|null>}
 */
const findPhoneAccount = async (phoneE164, role = null) => {
    const scope = roleScope(role);
    const user = await User.findOne({ phoneE164, ...scope }).sort({ createdAt: 1 });
    if (user) return user;
    return User.findOne({ provider: "phone", phoneE164: null, phone: phoneE164, ...scope }).sort({
        createdAt: 1
    });
};

module.exports = {
    claimEmailAccount,
    findOrCreateEmailAccount,
    findPhoneAccount
};
