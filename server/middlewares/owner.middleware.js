const AppError = require("../utils/AppError.util");
const { isOwnerRole } = require("../utils/roles.util");

/**
 * Autoservice owners (role "mechanic") — and admins — only. Must run after
 * `protect`. A driver account that wants to list a shop signs in again
 * choosing "autoservice owner", which gives them a separate owner account.
 */
const ownerOnly = (req, res, next) => {
    if (!isOwnerRole(req.user?.role)) {
        const err = new AppError("Only autoservice owner accounts can do this.", 403);
        err.code = "OWNERS_ONLY";
        return next(err);
    }
    next();
};

module.exports = ownerOnly;
