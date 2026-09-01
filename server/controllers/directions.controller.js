const catchAsync = require("../utils/catchAsync.util");
const AppError = require("../utils/AppError.util");
const { fetchRoute, isConfigured } = require("../utils/directions.util");

const COORD_RE = /^-?\d{1,3}(\.\d+)?,-?\d{1,3}(\.\d+)?$/;

/**
 * GET /directions?origin=lat,lng&destination=lat,lng&mode=driving|walking
 *
 * Proxies the Google Directions API so the key never ships in the app.
 * `mode` is optional and validated against an allow-list in
 * directions.util (anything unrecognised, including an absent value from
 * an older build, means driving), so it can be forwarded into Google's URL
 * without being a query-injection surface.
 *
 * Returns { route: { coordinates, distance, duration, distanceMeters,
 * durationSeconds, mode } }.
 */
const getDirections = catchAsync(async (req, res, next) => {
    const { origin, destination, mode } = req.query;

    if (!COORD_RE.test(origin || "") || !COORD_RE.test(destination || "")) {
        return next(new AppError('origin and destination must be "lat,lng".', 400));
    }

    if (!isConfigured()) {
        return next(new AppError("Directions service is not configured.", 500));
    }

    const route = await fetchRoute(origin, destination, mode);

    return res.status(200).json({ success: true, route });
});

module.exports = { getDirections };
