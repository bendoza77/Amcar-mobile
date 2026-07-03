const catchAsync = require("../utils/catchAsync.util");
const AppError = require("../utils/AppError.util");
const {
    searchPlaces,
    suggestPlaces,
    resolvePlace,
    isConfigured
} = require("../utils/geocode.util");

/**
 * GET /geocode?q=<street/city/district>&lang=ka|en&full=true
 * Proxies Google place search (key stays server-side) for the map's
 * location search.
 *
 * Default: typing-time suggestions — { places: [{ name, placeId }] }
 * (autocomplete) or { places: [{ name, coordinate }] } (geocoding
 * fallback). With full=true it always geocodes the raw text, for the
 * "user typed a complete address and hit search" path.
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

    const places =
        req.query.full === "true"
            ? await searchPlaces(q, lang)
            : await suggestPlaces(q, lang);

    return res.status(200).json({ success: true, places });
});

/**
 * GET /geocode/place?id=<placeId>&lang=ka|en
 * Coordinates for a tapped autocomplete suggestion.
 * Returns { place: { name, coordinate } }.
 */
const getPlace = catchAsync(async (req, res, next) => {
    const id = typeof req.query.id === "string" ? req.query.id.trim() : "";
    const lang = req.query.lang === "en" ? "en" : "ka";

    if (!id || id.length > 300) {
        return next(new AppError("Place id is invalid.", 400));
    }
    if (!isConfigured()) {
        return next(new AppError("Place search is not configured.", 500));
    }

    const place = await resolvePlace(id, lang);

    return res.status(200).json({ success: true, place });
});

module.exports = { getPlaces, getPlace };
