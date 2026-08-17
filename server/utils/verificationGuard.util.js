/**
 * Per-phone-number abuse guard for the SMS verification endpoints.
 *
 * express-rate-limit already caps requests per IP (see app.js). That is
 * not enough on its own: one attacker rotating IPs can still bomb a
 * single victim's phone with SMS, and one IP behind carrier NAT can be
 * hundreds of legitimate users. So the IP limiter and this per-number
 * guard are deliberately layered — a request has to satisfy both.
 *
 * What this enforces:
 *   · a cooldown between two sends to the same number (resend spam)
 *   · a ceiling on sends per number per hour (SMS-cost / harassment)
 *   · a ceiling on wrong codes before the number is locked out (brute
 *     force — a 6-digit code is only a million combinations)
 *
 * ── Scope, honestly ───────────────────────────────────────────────────
 * State is in-process. It resets on redeploy and is NOT shared between
 * instances, so on a multi-instance deployment the effective limits are
 * multiplied by the instance count. That is acceptable here because
 * Twilio Verify enforces its own per-number send and check limits
 * server-side (max 5 checks per verification, rate limits per number) and
 * is the real backstop. Move this to Redis before scaling out if the
 * exact numbers below start mattering.
 */

/** Minimum gap between two sends to the same number. */
const SEND_COOLDOWN_MS = 60_000;

/** Rolling window for the send ceiling. */
const SEND_WINDOW_MS = 60 * 60_000;

/** Sends allowed to one number inside SEND_WINDOW_MS. */
const MAX_SENDS_PER_WINDOW = 5;

/** Wrong codes tolerated before the number is locked out. */
const MAX_FAILED_CHECKS = 6;

/** How long a number stays locked after MAX_FAILED_CHECKS. */
const LOCKOUT_MS = 15 * 60_000;

/** Hard ceiling on tracked numbers, so the map can't grow without bound. */
const MAX_TRACKED = 10_000;

/** Entries untouched for this long are swept. */
const ENTRY_TTL_MS = Math.max(SEND_WINDOW_MS, LOCKOUT_MS) + 60_000;

/**
 * @typedef {Object} GuardEntry
 * @property {number[]} sends timestamps of recent sends
 * @property {number} failedChecks wrong codes since the last success
 * @property {number} lockedUntil epoch ms; 0 when not locked
 * @property {number} touched epoch ms of the last interaction
 */

/** @type {Map<string, GuardEntry>} */
const entries = new Map();

const now = () => Date.now();

/** @returns {GuardEntry} */
const entryFor = (phone) => {
    let entry = entries.get(phone);
    if (!entry) {
        // Evict the least recently touched entry rather than letting a
        // flood of distinct numbers grow the map indefinitely.
        if (entries.size >= MAX_TRACKED) {
            const oldest = entries.keys().next().value;
            if (oldest !== undefined) entries.delete(oldest);
        }
        entry = { sends: [], failedChecks: 0, lockedUntil: 0, touched: now() };
        entries.set(phone, entry);
    }
    entry.touched = now();
    return entry;
};

const secondsUntil = (timestamp) => Math.max(1, Math.ceil((timestamp - now()) / 1000));

/**
 * May we send a code to this number right now?
 *
 * @param {string} phoneE164
 * @returns {{ allowed: boolean, retryAfter: number, reason: string|null }}
 *   `retryAfter` is in seconds and is 0 when allowed. `reason` is a stable
 *   machine key ("cooldown" | "quota" | "locked"), never user-facing text.
 */
const canSend = (phoneE164) => {
    const entry = entryFor(phoneE164);
    const current = now();

    if (entry.lockedUntil > current) {
        return { allowed: false, retryAfter: secondsUntil(entry.lockedUntil), reason: "locked" };
    }

    // Drop sends that fell out of the rolling window.
    entry.sends = entry.sends.filter((at) => current - at < SEND_WINDOW_MS);

    const lastSend = entry.sends[entry.sends.length - 1];
    if (lastSend !== undefined && current - lastSend < SEND_COOLDOWN_MS) {
        return {
            allowed: false,
            retryAfter: secondsUntil(lastSend + SEND_COOLDOWN_MS),
            reason: "cooldown"
        };
    }

    if (entry.sends.length >= MAX_SENDS_PER_WINDOW) {
        return {
            allowed: false,
            retryAfter: secondsUntil(entry.sends[0] + SEND_WINDOW_MS),
            reason: "quota"
        };
    }

    return { allowed: true, retryAfter: 0, reason: null };
};

/**
 * Records a send that Twilio actually accepted. Called only on success,
 * so a provider outage doesn't burn the user's quota.
 *
 * @param {string} phoneE164
 */
const recordSend = (phoneE164) => {
    const entry = entryFor(phoneE164);
    entry.sends.push(now());
    // A fresh code restarts the guess budget.
    entry.failedChecks = 0;
};

/**
 * May we check a code for this number right now?
 *
 * @param {string} phoneE164
 * @returns {{ allowed: boolean, retryAfter: number }}
 */
const canCheck = (phoneE164) => {
    const entry = entryFor(phoneE164);
    if (entry.lockedUntil > now()) {
        return { allowed: false, retryAfter: secondsUntil(entry.lockedUntil) };
    }
    return { allowed: true, retryAfter: 0 };
};

/**
 * Records a wrong code and locks the number once the budget is spent.
 *
 * @param {string} phoneE164
 * @returns {boolean} true when this attempt triggered the lockout
 */
const recordFailedCheck = (phoneE164) => {
    const entry = entryFor(phoneE164);
    entry.failedChecks += 1;
    if (entry.failedChecks >= MAX_FAILED_CHECKS) {
        entry.lockedUntil = now() + LOCKOUT_MS;
        entry.failedChecks = 0;
        return true;
    }
    return false;
};

/**
 * Clears every counter for a number after a successful verification.
 * @param {string} phoneE164
 */
const clear = (phoneE164) => {
    entries.delete(phoneE164);
};

// Periodic sweep of numbers nobody has touched in a while. Unref'd so it
// never holds the process open, and cheap — it runs four times an hour.
const sweeper = setInterval(() => {
    const cutoff = now() - ENTRY_TTL_MS;
    for (const [phone, entry] of entries) {
        if (entry.touched < cutoff) entries.delete(phone);
    }
}, 15 * 60_000);
sweeper.unref?.();

module.exports = {
    canSend,
    recordSend,
    canCheck,
    recordFailedCheck,
    clear,
    SEND_COOLDOWN_MS,
    MAX_SENDS_PER_WINDOW,
    MAX_FAILED_CHECKS
};
