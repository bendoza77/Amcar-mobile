const AppError = require("./AppError.util");

/**
 * Google Directions API wrapper. Requires GOOGLE_MAPS_API_KEY in .env
 * (Directions API must be enabled for the key's Cloud project).
 */

/** Decodes Google's encoded polyline format into {latitude, longitude}[]. */
const decodePolyline = (encoded) => {
    const points = [];
    let index = 0;
    let lat = 0;
    let lng = 0;

    while (index < encoded.length) {
        let result = 0;
        let shift = 0;
        let byte;
        do {
            byte = encoded.charCodeAt(index++) - 63;
            result |= (byte & 0x1f) << shift;
            shift += 5;
        } while (byte >= 0x20);
        lat += result & 1 ? ~(result >> 1) : result >> 1;

        result = 0;
        shift = 0;
        do {
            byte = encoded.charCodeAt(index++) - 63;
            result |= (byte & 0x1f) << shift;
            shift += 5;
        } while (byte >= 0x20);
        lng += result & 1 ? ~(result >> 1) : result >> 1;

        points.push({ latitude: lat / 1e5, longitude: lng / 1e5 });
    }

    return points;
};

const isConfigured = () => Boolean(process.env.GOOGLE_MAPS_API_KEY);

/**
 * Travel modes the app is allowed to ask for.
 *
 * An allow-list, not a pass-through: `mode` reaches Google's URL, and the
 * remaining modes are either meaningless here (`transit` needs departure
 * times and returns fare/step data nothing renders) or unavailable in
 * Georgia (`bicycling`). Anything else falls back to driving rather than
 * erroring, so an older or newer client can never be told "no route".
 */
const TRAVEL_MODES = Object.freeze(["driving", "walking"]);
const DEFAULT_TRAVEL_MODE = "driving";

/**
 * @param {unknown} mode
 * @returns {"driving"|"walking"}
 */
const normalizeTravelMode = (mode) => {
    const value = String(mode ?? "").toLowerCase();
    return TRAVEL_MODES.includes(value) ? value : DEFAULT_TRAVEL_MODE;
};

// Small TTL cache — every Directions call is billable and takes hundreds
// of ms, and the same origin/destination pair recurs (re-opening a route,
// the SOS screen re-mounting). Coordinates are rounded to ~11 m so GPS
// jitter between requests still hits the same entry.
const ROUTE_CACHE_TTL_MS = 5 * 60 * 1000;
const ROUTE_CACHE_MAX = 200;
const routeCache = new Map(); // key -> { route, expires }

const roundCoords = (pair) =>
    pair
        .split(",")
        .map((n) => Number(n).toFixed(4))
        .join(",");

const cacheGet = (key) => {
    const hit = routeCache.get(key);
    if (!hit) return null;
    if (hit.expires < Date.now()) {
        routeCache.delete(key);
        return null;
    }
    return hit.route;
};

const cacheSet = (key, route) => {
    // Oldest-entry eviction keeps the map bounded (Map preserves
    // insertion order).
    if (routeCache.size >= ROUTE_CACHE_MAX && !routeCache.has(key)) {
        routeCache.delete(routeCache.keys().next().value);
    }
    routeCache.set(key, { route, expires: Date.now() + ROUTE_CACHE_TTL_MS });
};

/**
 * Route between two "lat,lng" strings, for one travel mode.
 *
 * The mode is part of the cache key, not just the request: a walking route
 * and a driving route between the same two points are different geometry
 * with a very different duration, and serving one for the other is how a
 * 4-minute drive becomes a 4-minute walk.
 *
 * Resolves to { coordinates, distance, duration, distanceMeters,
 * durationSeconds, mode }.
 *
 * @param {string} origin "lat,lng"
 * @param {string} destination "lat,lng"
 * @param {string} [mode] see TRAVEL_MODES; anything else means driving
 */
const fetchRoute = async (origin, destination, mode) => {
    const travelMode = normalizeTravelMode(mode);
    const cacheKey = `${travelMode}|${roundCoords(origin)}|${roundCoords(destination)}`;
    const cached = cacheGet(cacheKey);
    if (cached) return cached;
    const url = new URL("https://maps.googleapis.com/maps/api/directions/json");
    url.searchParams.set("origin", origin);
    url.searchParams.set("destination", destination);
    url.searchParams.set("mode", travelMode);
    url.searchParams.set("key", process.env.GOOGLE_MAPS_API_KEY);

    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) {
        throw new AppError(`Directions API responded ${response.status}`, 502);
    }

    const data = await response.json();
    if (data.status !== "OK" || !data.routes?.length) {
        throw new AppError(
            data.error_message || `No route found (${data.status}).`,
            data.status === "ZERO_RESULTS" ? 404 : 502
        );
    }

    const route = data.routes[0];
    const leg = route.legs[0];

    // Step-level polylines give the full road geometry; the overview
    // polyline is simplified and cuts corners at street level.
    const coordinates = [];
    for (const step of leg.steps) {
        for (const point of decodePolyline(step.polyline.points)) {
            const last = coordinates[coordinates.length - 1];
            if (
                !last ||
                last.latitude !== point.latitude ||
                last.longitude !== point.longitude
            ) {
                coordinates.push(point);
            }
        }
    }

    // The numeric pair alongside the display strings: the app scales them
    // by how much of the route is left as the user drives (a frozen
    // "5.2 km · 12 min" next to a shrinking line reads as broken), and
    // Google's own text is not something to parse back into a number.
    const resolved = {
        coordinates,
        distance: leg.distance.text,
        duration: leg.duration.text,
        distanceMeters: leg.distance.value,
        durationSeconds: leg.duration.value,
        // Echoed back so the client labels the route with the mode it
        // actually got, not the one it asked for.
        mode: travelMode
    };
    cacheSet(cacheKey, resolved);
    return resolved;
};

module.exports = { fetchRoute, isConfigured, normalizeTravelMode, TRAVEL_MODES };
