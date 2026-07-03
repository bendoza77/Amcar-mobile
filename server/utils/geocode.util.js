const AppError = require("./AppError.util");

/**
 * Google place search, proxied server-side so the Maps key never ships
 * in the app (same pattern as directions). Two layers:
 *
 * 1. `suggestPlaces` — Google-Maps-style suggestions while typing
 *    ("წერეთელი" → Tsereteli Ave Tbilisi, Tsereteli St Kutaisi, …) via
 *    the Places Autocomplete API. Suggestions carry a `placeId`;
 *    `resolvePlace` turns the tapped one into coordinates (Place
 *    Details). If the key's Cloud project doesn't have the Places API
 *    enabled, autocomplete is disabled for the process and we fall
 *    back to layer 2 transparently.
 * 2. `searchPlaces` — the Geocoding API for free-text/full addresses
 *    ("წერეთლის 186"), which returns coordinates directly.
 *
 * Results are biased to Georgia (country:GE) — the catalogue is
 * Georgia-only, so a search for "Paris" should surface the Georgian
 * village, not France.
 */

const isConfigured = () => Boolean(process.env.GOOGLE_MAPS_API_KEY);

// Place lookups repeat heavily (every user types the same streets and
// districts) and each is billable — cache by query/place id.
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 500;
const cache = new Map(); // key -> { value, expires }

const cacheGet = (key) => {
    const hit = cache.get(key);
    if (!hit) return null;
    if (hit.expires < Date.now()) {
        cache.delete(key);
        return null;
    }
    return hit.value;
};

const cacheSet = (key, value) => {
    if (cache.size >= CACHE_MAX && !cache.has(key)) {
        cache.delete(cache.keys().next().value);
    }
    cache.set(key, { value, expires: Date.now() + CACHE_TTL_MS });
};

/**
 * Free-text search via the Geocoding API.
 * Resolves to [{ name, coordinate: { latitude, longitude } }].
 */
const searchPlaces = async (query, language = "ka") => {
    const cacheKey = `g|${language}|${query.toLowerCase()}`;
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

// Flipped off (for this process) the first time Places Autocomplete
// answers REQUEST_DENIED — no point paying a failing round-trip per
// keystroke when the key can't use the Places API.
let autocompleteAvailable = true;

/**
 * Typing-time suggestions. Resolves to a list where each entry is
 * either { name, placeId } (autocomplete — resolve coordinates with
 * `resolvePlace` when the user picks it) or { name, coordinate }
 * (geocoding fallback).
 */
const suggestPlaces = async (query, language = "ka") => {
    if (!autocompleteAvailable) return searchPlaces(query, language);

    const cacheKey = `a|${language}|${query.toLowerCase()}`;
    const cached = cacheGet(cacheKey);
    if (cached) return cached;

    let data;
    try {
        const url = new URL(
            "https://maps.googleapis.com/maps/api/place/autocomplete/json"
        );
        url.searchParams.set("input", query);
        url.searchParams.set("language", language);
        url.searchParams.set("components", "country:ge");
        url.searchParams.set("key", process.env.GOOGLE_MAPS_API_KEY);

        const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
        if (!response.ok) {
            throw new AppError(`Autocomplete API responded ${response.status}`, 502);
        }
        data = await response.json();
    } catch {
        // Network hiccup / timeout — the geocoder can still answer.
        return searchPlaces(query, language);
    }

    if (data.status === "REQUEST_DENIED") {
        autocompleteAvailable = false;
        console.warn(
            "Places Autocomplete denied for this key — falling back to the Geocoding API.",
            data.error_message || ""
        );
        return searchPlaces(query, language);
    }
    if (data.status !== "OK" && data.status !== "ZERO_RESULTS") {
        return searchPlaces(query, language);
    }

    const places = (data.predictions || []).slice(0, 5).map((p) => ({
        name: p.description,
        placeId: p.place_id
    }));

    cacheSet(cacheKey, places);
    return places;
};

/**
 * Coordinates for a tapped autocomplete suggestion (Place Details).
 * Resolves to { name, coordinate }.
 */
const resolvePlace = async (placeId, language = "ka") => {
    const cacheKey = `d|${language}|${placeId}`;
    const cached = cacheGet(cacheKey);
    if (cached) return cached;

    const url = new URL(
        "https://maps.googleapis.com/maps/api/place/details/json"
    );
    url.searchParams.set("place_id", placeId);
    url.searchParams.set("language", language);
    url.searchParams.set("fields", "formatted_address,geometry,name");
    url.searchParams.set("key", process.env.GOOGLE_MAPS_API_KEY);

    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) {
        throw new AppError(`Place Details API responded ${response.status}`, 502);
    }

    const data = await response.json();
    if (data.status === "NOT_FOUND" || data.status === "ZERO_RESULTS") {
        throw new AppError("Place not found.", 404);
    }
    if (data.status !== "OK" || !data.result?.geometry?.location) {
        throw new AppError(
            data.error_message || `Place lookup failed (${data.status}).`,
            502
        );
    }

    const place = {
        name: data.result.formatted_address || data.result.name,
        coordinate: {
            latitude: data.result.geometry.location.lat,
            longitude: data.result.geometry.location.lng
        }
    };

    cacheSet(cacheKey, place);
    return place;
};

module.exports = { searchPlaces, suggestPlaces, resolvePlace, isConfigured };
