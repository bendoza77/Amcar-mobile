const jwt = require("jsonwebtoken");
const User = require("../models/user.model");
const catchAsync = require("../utils/catchAsync.util");
const AppError = require("../utils/AppError.util");
const { isPromotableToAdmin } = require("../utils/roles.util");

// Emails listed in ADMIN_EMAILS (comma-separated) are promoted to admin
// on sight. Env vars don't change at runtime, so parse once at boot
// instead of on every request.
const ADMIN_EMAILS = new Set(
    (process.env.ADMIN_EMAILS || "")
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
);

// Everything downstream controllers actually read off req.user — keeps
// OTP fields, push tokens and provider ids out of the per-request fetch.
const USER_FIELDS = "fullname email avatar phone role emailVerified favorites";

/**
 * Requires a valid `Authorization: Bearer <jwt>` header and
 * attaches the authenticated user to req.user.
 */
const protect = catchAsync(async (req, res, next) => {
    const header = req.headers.authorization;
    const token = header && header.startsWith("Bearer ") ? header.split(" ")[1] : null;

    if (!token) {
        return next(new AppError("You are not logged in. Please log in to get access.", 401));
    }

    // jwt.verify throws JsonWebTokenError/TokenExpiredError — the global
    // error handler already maps both to friendly 401s.
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const user = await User.findById(decoded.id).select(USER_FIELDS);
    if (!user) {
        return next(new AppError("The user belonging to this token no longer exists.", 401));
    }

    // Idempotent admin promotion — survives fresh sign-ups. Only for a
    // VERIFIED address: `email` is also a free-text profile field, and
    // without this anyone could type an admin's address into their own
    // profile (PATCH /users/me) and be promoted on their next request.
    //
    // Only the DRIVER-side account is promoted. The same address may also
    // hold an autoservice-owner account; promoting that one would strip its
    // owner tools and collide with the driver account's own promotion on
    // the email + role unique index, failing every request it makes.
    if (
        user.email &&
        user.emailVerified === true &&
        ADMIN_EMAILS.has(user.email) &&
        user.role !== "admin" &&
        isPromotableToAdmin(user.role)
    ) {
        user.role = "admin";
        await user.save();
    }

    req.user = user;
    next();
});

module.exports = protect;
