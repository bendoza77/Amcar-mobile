/**
 * Georgian phone-number normalization and validation.
 *
 * This is the AUTHORITATIVE check. The app runs the same rules for
 * instant feedback (client/src/utils/phone.js), but that copy exists only
 * to keep the keyboard honest — nothing arriving over the wire is
 * trusted, and every number is re-normalized and re-validated here before
 * it reaches Twilio or the database.
 *
 * Georgian mobile numbers are nine local digits beginning with 5
 * (5XX XXX XXX) behind country code 995, so the canonical E.164 form is
 * always exactly +995 followed by nine digits: +9955XXXXXXXX.
 * Landlines (3XX…) are rejected on purpose — they cannot receive an SMS.
 */

const COUNTRY_CODE = "995";
const LOCAL_DIGITS = 9;

/** Canonical E.164 for a Georgian mobile: +995 then 5 then 8 digits. */
const E164_RE = /^\+9955\d{8}$/;

/**
 * Reduces any of the shapes a human might type or paste to canonical
 * E.164, or returns null when the input cannot be one.
 *
 * Accepted inputs (spaces, dashes, brackets and dots are ignored):
 *   +995 599 12 34 56 · 995599123456 · 00995599123456 · 599123456 · 0599123456
 *
 * @param {unknown} input
 * @returns {string|null} "+9955XXXXXXXX", or null when it isn't a valid
 *   Georgian mobile number.
 */
const normalizeGeorgianPhone = (input) => {
    if (typeof input !== "string") return null;

    // Strip formatting. Letters are NOT stripped — a number containing
    // them is malformed input, not a formatted number, so it must fail
    // rather than silently become a different number.
    const cleaned = input.replace(/[\s().-]/g, "");
    if (!/^\+?\d+$/.test(cleaned)) return null;

    let digits = cleaned.startsWith("+") ? cleaned.slice(1) : cleaned;

    // International prefix dialled the old way.
    if (digits.startsWith("00")) digits = digits.slice(2);

    if (digits.startsWith(COUNTRY_CODE)) {
        digits = digits.slice(COUNTRY_CODE.length);
    } else if (digits.length === LOCAL_DIGITS + 1 && digits.startsWith("0")) {
        // Some people write the national number with a leading zero.
        digits = digits.slice(1);
    }

    if (digits.length !== LOCAL_DIGITS) return null;

    const e164 = `+${COUNTRY_CODE}${digits}`;
    return E164_RE.test(e164) ? e164 : null;
};

/**
 * @param {unknown} input
 * @returns {boolean} whether the input normalizes to a Georgian mobile.
 */
const isValidGeorgianPhone = (input) => normalizeGeorgianPhone(input) !== null;

/**
 * Masks a number for logs and for anything that might be echoed back.
 * "+995599123456" → "+995 5** *** *56". Never log the full number.
 *
 * @param {string|null|undefined} e164
 * @returns {string}
 */
const maskPhone = (e164) => {
    if (typeof e164 !== "string" || !E164_RE.test(e164)) return "unknown";
    const local = e164.slice(4); // the nine local digits
    return `+${COUNTRY_CODE} ${local[0]}** *** *${local.slice(-2)}`;
};

module.exports = {
    normalizeGeorgianPhone,
    isValidGeorgianPhone,
    maskPhone,
    COUNTRY_CODE,
    LOCAL_DIGITS
};
