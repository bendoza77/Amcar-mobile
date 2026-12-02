const { OAuth2Client } = require("google-auth-library");
const jwt = require("jsonwebtoken");
const User = require("../models/user.model");
const catchAsync = require("../utils/catchAsync.util");
const AppError = require("../utils/AppError.util");
const { publicUser } = require("./auth.controller");
const { normalizeEmail } = require("../utils/accountMatch.util");
const { claimEmailAccount, findPhoneAccount } = require("../utils/accountLookup.util");
const { normalizeGeorgianPhone } = require("../utils/phone.util");
const { normalizeRole, roleScope, roleForNewAccount } = require("../utils/roles.util");
const {
    verifyIdToken: verifyFirebaseIdToken,
    isConfigured: firebaseConfigured
} = require("../utils/firebaseAdmin.util");

const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const signToken = (id) =>
    jwt.sign({ id }, process.env.JWT_SECRET, {
        expiresIn: process.env.JWT_EXPIRES_IN || "30d"
    });

const googleOauthMobile = catchAsync(async (req, res, next) => {
    const { idToken } = req.body;
    // Per-role accounts, exactly as the email and phone sign-ins: one
    // Google account can hold a driver account and an owner account.
    const role = normalizeRole(req.body.role);

    if (!idToken) {
        return next(new AppError("idToken is required", 400));
    }

    // verifyIdToken throws on a bad/expired token — translate that
    // into a 401 instead of letting it surface as a generic 500.
    let payload;
    try {
        const ticket = await client.verifyIdToken({
            idToken,
            audience: process.env.GOOGLE_CLIENT_ID
        });
        payload = ticket.getPayload();
    } catch (err) {
        return next(new AppError("Invalid or expired Google token. Please sign in again.", 401));
    }

    const { name, picture, sub, email_verified: emailVerified } = payload;
    const email = normalizeEmail(payload.email) || null;

    let user = await User.findOne({ provider: "google", providerId: sub, ...roleScope(role) }).sort({
        createdAt: 1
    });

    // Link an existing account by email only when Google vouches for the
    // address — an unverified email could belong to someone else — and
    // only an account that address is the identity of: one where it was
    // verified, or that has no other way in. An address merely typed into
    // a phone account's profile is released instead (utils/accountMatch).
    if (!user && email && emailVerified) {
        user = await claimEmailAccount(email, role);

        if (user) {
            user.provider = "google";
            user.providerId = sub;
            user.emailVerified = true;
            if (!user.fullname) user.fullname = name;
            await user.save();
        }
    }

    if (!user) {
        try {
            user = await User.create({
                fullname: name,
                email,
                avatar: picture || undefined,
                provider: "google",
                providerId: sub,
                emailVerified: Boolean(emailVerified),
                role: roleForNewAccount(role)
            });
        } catch (err) {
            // A double tap: the unique index on provider + providerId
            // turned the second create away, so sign into the first.
            if (err.code !== 11000) throw err;
            user = await User.findOne({ provider: "google", providerId: sub, ...roleScope(role) }).sort({
                createdAt: 1
            });
            if (!user) throw err;
        }
    }

    const token = signToken(user._id);

    return res.status(200).json({
        success: true,
        token,
        user: {
            id: user._id,
            fullname: user.fullname,
            email: user.email,
            avatar: user.avatar,
            phone: user.phone,
            role: user.role,
            accountType: user.role === "mechanic" ? "owner" : "client"
        }
    });
});

/**
 * POST /auth/phone/firebase  { idToken }
 * Completes Firebase phone-number sign-in: the app sends the SMS and
 * verifies the code with Firebase, then hands us the resulting ID
 * token. We verify it server-side (so the phone number can't be
 * spoofed), find-or-create the matching user keyed on the Firebase
 * uid, and issue our own 30-day JWT.
 */
const phoneFirebaseAuth = catchAsync(async (req, res, next) => {
    const { idToken } = req.body;

    if (!idToken) {
        return next(new AppError("idToken is required", 400));
    }

    if (!firebaseConfigured()) {
        return next(new AppError("Phone sign-in is not configured.", 500));
    }

    let decoded;
    try {
        decoded = await verifyFirebaseIdToken(idToken);
    } catch (err) {
        return next(new AppError("Invalid or expired token. Please sign in again.", 401));
    }

    const uid = decoded.uid;
    const phone = decoded.phone_number || null;

    if (!phone) {
        return next(new AppError("This token has no verified phone number.", 401));
    }

    // The same identity the Twilio flow keys on, so a number signs into
    // one account whichever build it signs in from.
    const phoneE164 = normalizeGeorgianPhone(phone);

    let user = await User.findOne({ provider: "phone", providerId: uid });

    // Only an account this number signs in to — never one that just lists
    // it as a contact number (see utils/accountMatch.util.js).
    if (!user && phoneE164) user = await findPhoneAccount(phoneE164);
    if (!user && !phoneE164) {
        user = await User.findOne({ provider: "phone", phone }).sort({ createdAt: 1 });
    }

    if (user) {
        user.provider = "phone";
        user.providerId = uid;
        user.phone = phone;
        user.phoneVerified = true;
        // Only when no other account holds the number already — the
        // unique index would reject the save and fail the sign-in.
        if (phoneE164 && !user.phoneE164 && !(await User.exists({ phoneE164, role: user.role }))) {
            user.phoneE164 = phoneE164;
            user.phoneVerifiedAt = new Date();
        }
        await user.save();
    } else {
        try {
            user = await User.create({
                phone,
                phoneE164,
                provider: "phone",
                providerId: uid,
                phoneVerified: true,
                phoneVerifiedAt: new Date()
            });
        } catch (err) {
            if (err.code !== 11000) throw err;
            user = phoneE164
                ? await User.findOne({ phoneE164 }).sort({ createdAt: 1 })
                : await User.findOne({ provider: "phone", providerId: uid });
            if (!user) throw err;
        }
    }

    return res.status(200).json({
        success: true,
        token: signToken(user._id),
        isNew: !user.fullname,
        user: publicUser(user)
    });
});

module.exports = { googleOauthMobile, phoneFirebaseAuth };
