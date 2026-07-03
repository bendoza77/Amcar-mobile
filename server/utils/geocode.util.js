const AppError = require("./AppError.util");

/**
 * Google Geocoding API wrapper — free-text place search ("წერეთლის 186",
 * "Kutaisi", "საბურთალო") resolved to coordinates. Proxied server-side
 * so the Maps key never ships in the app (same pattern as directions).
 *
 * Results are biased to Georgia (region=ge + country:GE component
 * filter) — the catalogue is Georgia-only, so a search for "Paris"
 * should surface the Georgian village, not France.
 *
 * Requires the Geocoding API to be enabled for the key's Cloud project.
 */

const isConfigured = () => Boolean(process.env.GOOGLE_MAPS_API_KEY);

// Same shape as the directions cache: place lookups repeat heavily
// (every user types the same streets/districts) and each is billable.
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 300;
const cache = new Map(); // "lang|query" -> { places, expires }

const cacheGet = (key) => {
    const hit = cache.get(key);
    if (!hit) return null;
    if (hit.expires < Date.now()) {
        cache.delete(key);
        return null;
    }
    return hit.places;
};

const cacheSet = (key, places) => {
    if (cache.size >= CACHE_MAX && !cache.has(key)) {
        cache.delete(cache.keys().next().value);
    }
    cache.set(key, { places, expires: Date.now() + CACHE_TTL_MS });
};

/**
 * Top matches for a free-text query.
 * Resolves to [{ name, coordinate: { latitude, longitude } }].
 *
 * @param {string} query    street / city / district text
 * @param {string} language "ka" | "en" — result labels' language
 */
const searchPlaces = async (query, language = "ka") => {
    const cacheKey = `${language}|${query.toLowerCase()}`;
    const cached = cacheGet(cacheKey);
    if (cached) return cached;

    const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
    url.searchParams.set("address", query);
    url.searchParams.set("language", language);
    url.searchParams.set("region", "ge");
    url.searchParams.set("components", "country:GE");
    url.searchParams.set("key", process.env.GOOGLE_MAPS_API_KEY);

    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) {
        throw new AppError(`Geocoding API responded ${response.status}`, 502);
    }

    const data = await response.json();
    // ZERO_RESULTS is a normal "nothing found", not an error.
    if (data.status !== "OK" && data.status !== "ZERO_RESULTS") {
        throw new AppError(
            data.error_message || `Place search failed (${data.status}).`,
            502
        );
    }

    const places = (data.results || []).slice(0, 5).map((r) => ({
        name: r.formatted_address,
        coordinate: {
            latitude: r.geometry.location.lat,
            longitude: r.geometry.location.lng
        }
    }));

    cacheSet(cacheKey, places);
    return places;
};

module.exports = { searchPlaces, isConfigured };
