const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const EmailCode = require("../models/emailCode.model");
const catchAsync = require("../utils/catchAsync.util");
const AppError = require("../utils/AppError.util");
const { sendOtpEmail, isConfigured: emailConfigured } = require("../utils/email.util");
const { normalizeEmail } = require("../utils/accountMatch.util");
const { findOrCreateEmailAccount } = require("../utils/accountLookup.util");
const { normalizeRole } = require("../utils/roles.util");

const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const incorrectCode = () => new AppError("The code is incorrect. Please try again.", 401);

/**
 * Why a code did not check out, counting the wrong guess against the live
 * code. The code is burned after MAX_OTP_ATTEMPTS so 4 digits can't be
 * brute-forced, and an expired one is removed rather than left for
 * MongoDB's minute-ish sweep.
 *
 * @param {string} email normalized
 * @returns {Promise<AppError>}
 */
const rejectEmailCode = async (email) => {
    const pending = await EmailCode.findOneAndUpdate(
        { email },
        { $inc: { attempts: 1 } },
        { new: true }
    );
    if (!pending) return incorrectCode();

    if (pending.expiresAt <= new Date()) {
        await EmailCode.deleteOne({ _id: pending._id });
        return new AppError("This code has expired. Please request a new one.", 401);
    }
    if (pending.attempts >= MAX_OTP_ATTEMPTS) {
        await EmailCode.deleteOne({ _id: pending._id });
        return new AppError("Too many wrong attempts. Please request a new code.", 401);
    }
    return incorrectCode();
};

const signToken = (id) =>
    jwt.sign({ id }, process.env.JWT_SECRET, {
        expiresIn: process.env.JWT_EXPIRES_IN || "30d"
    });

const publicUser = (user) => ({
    id: user._id,
    fullname: user.fullname,
    email: user.email,
    avatar: user.avatar,
    phone: user.phone,
    role: user.role,
    // The website's name for the role: "owner" for an autoservice owner.
    accountType: user.role === "mechanic" ? "owner" : "client",
    emailVerified: user.emailVerified,
    phoneVerified: user.phoneVerified,
    // Favorited mechanic ids as strings, so the app can show the heart
    // state without a separate request.
    favorites: (user.favorites || []).map((id) => String(id))
});

/**
 * POST /auth/email/request-code  { email }
 * Generates a 4-digit code and emails it. The code is never returned in
 * the response — it is only ever delivered by email.
 *
 * No user is created here. The code waits in the emailcodes collection
 * and the account is found or created only once it is verified, so an
 * address that is mistyped, abandoned or not the requester's own leaves
 * nothing behind in users.
 */
const requestEmailCode = catchAsync(async (req, res, next) => {
    const email = normalizeEmail(req.body.email);

    if (!EMAIL_RE.test(email)) {
        return next(new AppError("Please provide a valid email address.", 400));
    }
    if (!emailConfigured()) {
        return next(new AppError("Email service is not configured.", 500));
    }

    const code = crypto.randomInt(1000, 10000);
    const pending = {
        $set: { code, attempts: 0, expiresAt: new Date(Date.now() + OTP_TTL_MS) }
    };
    try {
        await EmailCode.updateOne({ email }, pending, { upsert: true });
    } catch (err) {
        // Two requests for the same address raced to insert; the unique
        // index turned one away. The row exists now, so update it.
        if (err.code !== 11000) throw err;
        await EmailCode.updateOne({ email }, pending);
    }

    try {
        await sendOtpEmail(email, code);
    } catch (err) {
        console.error("OTP email failed:", err.message);
        return next(new AppError("Could not send the email. Please try again later.", 502));
    }

    return res.status(200).json({
        success: true,
        message: "Verification code sent."
    });
});

/**
 * POST /auth/email/verify  { email, code, role? }
 * Checks the code, then signs into the account this address belongs to
 * FOR THE CHOSEN ROLE — "client" (driver) or "mechanic" (autoservice
 * owner) — or creates it, if there is none, and issues a JWT. The same
 * address can hold one account of each role. No role (a build from before
 * the picker) keeps the address's original account.
 * `isNew` tells the client to ask for the user's fullname.
 */
const verifyEmailCode = catchAsync(async (req, res, next) => {
    const email = normalizeEmail(req.body.email);
    const code = Number(req.body.code);
    const role = normalizeRole(req.body.role);

    if (!EMAIL_RE.test(email) || !Number.isInteger(code)) {
        return next(new AppError("Email and code are required.", 400));
    }

    // Matching and deleting in one operation makes the code single-use:
    // two simultaneous requests with the right code cannot both get
    // through, because only one of them finds the row to delete.
    const consumed = await EmailCode.findOneAndDelete({
        email,
        code,
        attempts: { $lt: MAX_OTP_ATTEMPTS },
        expiresAt: { $gt: new Date() }
    });
    if (!consumed) return next(await rejectEmailCode(email));

    const user = await findOrCreateEmailAccount(email, role);

    return res.status(200).json({
        success: true,
        token: signToken(user._id),
        isNew: !user.fullname,
        user: publicUser(user)
    });
});

module.exports = {
    requestEmailCode,
    verifyEmailCode,
    signToken,
    publicUser
};
