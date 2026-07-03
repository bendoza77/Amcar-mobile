/**
 * Live open/closed detection from a mechanic's working hours.
 *
 * `hours` entries come from the admin form as { day, time } where
 * `day` is a free-text label (Georgian or English, single day, list or
 * range) and `time` is "HH:MM – HH:MM" or "Closed".
 *
 * The verdict is computed in Tbilisi time — Georgia is permanently
 * UTC+4 (no DST since 2005), so a fixed offset is exact and avoids
 * depending on the host's timezone database.
 *
 * NOTE: client/src/utils/openHours.js mirrors this logic — keep the
 * two in sync.
 */

const TBILISI_OFFSET_MS = 4 * 60 * 60 * 1000;

// Day-name prefixes → JS day index (0=Sunday … 6=Saturday).
// Order matters for Georgian: Monday–Thursday (ორშაბათი, სამშაბათი,
// ოთხშაბათი, ხუთშაბათი) all END in "შაბათი", so the specific prefixes
// must be tested before bare "შაბ" (Saturday).
const DAY_PREFIXES = [
    ["ორშაბ", 1], ["სამშაბ", 2], ["ოთხშაბ", 3], ["ხუთშაბ", 4],
    ["პარას", 5], ["კვირ", 0], ["შაბ", 6],
    ["mon", 1], ["tue", 2], ["wed", 3], ["thu", 4],
    ["fri", 5], ["sat", 6], ["sun", 0]
];

const ALL_DAYS = new Set([0, 1, 2, 3, 4, 5, 6]);

const dayFromToken = (token) => {
    if (!token) return null;
    for (const [prefix, day] of DAY_PREFIXES) {
        // Forward: "ორშაბათი".startsWith("ორშაბ"). Reverse (≥3 chars so a
        // stray letter can't match): abbreviations like "ორშ" or "პარ",
        // where the token is shorter than the canonical prefix.
        if (token.startsWith(prefix)) return day;
        if (token.length >= 3 && prefix.startsWith(token)) return day;
    }
    return null;
};

/** Set of day indexes a label covers; empty set = not recognised. */
const matchDays = (label) => {
    const norm = String(label || "").toLowerCase().replace(/[–—]/g, "-").trim();
    if (!norm) return new Set();

    if (/ყოველდღ|every\s?day|daily/.test(norm)) return ALL_DAYS;

    // Range: two day tokens joined by a dash ("mon-fri", "ორშ - პარ").
    // Expands with wrap-around, so "sat-mon" = sat, sun, mon.
    const range = norm.match(/([^\s,-]+)\s*-\s*([^\s,-]+)/);
    if (range) {
        const from = dayFromToken(range[1]);
        const to = dayFromToken(range[2]);
        if (from != null && to != null) {
            const days = new Set();
            for (let d = from; ; d = (d + 1) % 7) {
                days.add(d);
                if (d === to) break;
            }
            return days;
        }
    }

    // Single day or a comma/space separated list ("Mon, Wed, Fri").
    const days = new Set();
    for (const token of norm.split(/[\s,]+/)) {
        const day = dayFromToken(token);
        if (day != null) days.add(day);
    }
    return days;
};

/**
 * Parses a slot's time string.
 * Returns "closed", "always", { start, end } in minutes, or null when
 * unintelligible.
 */
const parseTimeRange = (time) => {
    const norm = String(time || "").toLowerCase().replace(/[–—]/g, "-").trim();
    if (!norm) return null;
    if (/closed|დაკეტ|დახურ/.test(norm)) return "closed";
    if (/24\s*\/\s*7|24\s*საათ|ღამ[ეი]ს\s*გარეშე/.test(norm)) return "always";

    const m = norm.match(/(\d{1,2})(?::(\d{2}))?\s*-\s*(\d{1,2})(?::(\d{2}))?/);
    if (!m) return null;

    const start = Number(m[1]) * 60 + Number(m[2] || 0);
    const end = Number(m[3]) * 60 + Number(m[4] || 0);
    if (start > 24 * 60 || end > 24 * 60) return null;
    // "00:00 - 00:00" reads as round-the-clock.
    if (start === end) return start === 0 ? "always" : null;
    return { start, end };
};

/**
 * True when the schedule says the mechanic is open right now
 * (Tbilisi time). Falls back to the stored boolean when there is no
 * schedule, or when none of the day labels are recognisable — a badly
 * entered schedule must not silently mark every day "closed".
 *
 * @param {Array<{day, time}>} hours
 * @param {boolean} fallback   the stored isOpen flag
 * @param {Date}   [now]       injectable for tests
 */
const isOpenNow = (hours, fallback = false, now = new Date()) => {
    if (!Array.isArray(hours) || hours.length === 0) return Boolean(fallback);

    const tbilisi = new Date(now.getTime() + TBILISI_OFFSET_MS);
    const today = tbilisi.getUTCDay();
    const minutes = tbilisi.getUTCHours() * 60 + tbilisi.getUTCMinutes();

    let recognisedAny = false;
    let todayUnparseable = false;

    for (const slot of hours) {
        const days = matchDays(slot?.day);
        if (days.size) recognisedAny = true;
        if (!days.has(today)) continue;

        const range = parseTimeRange(slot?.time);
        if (range === "closed") return false;
        if (range === "always") return true;
        if (!range) {
            todayUnparseable = true;
            continue;
        }

        if (range.start < range.end) {
            if (minutes >= range.start && minutes < range.end) return true;
        } else {
            // Overnight window, e.g. 22:00 - 04:00.
            if (minutes >= range.start || minutes < range.end) return true;
        }
        // Outside this window — keep scanning; a day can have several rows.
    }

    if (!recognisedAny || todayUnparseable) return Boolean(fallback);
    // Schedule understood: today missing or outside every window → closed.
    return false;
};

module.exports = { isOpenNow, matchDays, parseTimeRange };
