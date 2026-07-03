const catchAsync = require("../utils/catchAsync.util");
const AppError = require("../utils/AppError.util");
const { searchPlaces, isConfigured } = require("../utils/geocode.util");

/**
 * GET /geocode?q=<street/city/district>&lang=ka|en
 * Proxies the Google Geocoding API (key stays server-side) and returns
 * { places: [{ name, coordinate }] } for the map's place search.
 */
const getPlaces = catchAsync(async (req, res, next) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const lang = req.query.lang === "en" ? "en" : "ka";

    if (q.length < 2 || q.length > 120) {
        return next(new AppError("Query must be 2-120 characters.", 400));
    }
    if (!isConfigured()) {
        return next(new AppError("Place search is not configured.", 500));
    }

    const places = await searchPlaces(q, lang);

    return res.status(200).json({ success: true, places });
});

module.exports = { getPlaces };
