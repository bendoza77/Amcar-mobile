/**
 * SMS verification via Twilio Verify v2, over its HTTPS REST API.
 *
 * No `twilio` npm package on purpose. Verify needs exactly two POSTs with
 * Basic auth and a form body; the SDK would add a multi-megabyte
 * dependency tree (and its own HTTP stack) for that. This mirrors how
 * email.util.js already talks to Resend, so the server keeps one way of
 * calling third-party APIs.
 *
 * The credentials never leave this process — the app only ever talks to
 * our own /auth/phone/* routes, and the code itself is generated, sent
 * and checked by Twilio. We never see it, never store it, never log it.
 */

const VERIFY_BASE = "https://verify.twilio.com/v2/Services";

/** Twilio can be slow under load; longer than this and the app has given up anyway. */
const REQUEST_TIMEOUT_MS = 10_000;

const accountSid = () => process.env.TWILIO_ACCOUNT_SID;
const authToken = () => process.env.TWILIO_AUTH_TOKEN;
const serviceSid = () => process.env.TWILIO_VERIFY_SERVICE_SID;

/**
 * True when all three server-side secrets are present. Callers must check
 * this and fail cleanly rather than letting a 401 from Twilio surface as
 * a mystery error.
 */
const isConfigured = () =>
    Boolean(accountSid() && authToken() && serviceSid());

/**
 * A failure that came from Twilio (as opposed to our own validation).
 * `code` is Twilio's numeric error code when it gave one — controllers
 * map it to a user-facing message, and nothing from `message` is ever
 * shown to a user.
 */
class TwilioVerifyError extends Error {
    constructor(message, { status = 502, code = null } = {}) {
        super(message);
        this.name = "TwilioVerifyError";
        this.status = status;
        this.code = code;
    }
}

const authHeader = () =>
    `Basic ${Buffer.from(`${accountSid()}:${authToken()}`).toString("base64")}`;

/**
 * POSTs a form body to a Verify endpoint and returns the parsed JSON.
 *
 * @param {string} path e.g. "Verifications"
 * @param {Record<string, string>} fields
 * @returns {Promise<Object>}
 */
const post = async (path, fields) => {
    const url = `${VERIFY_BASE}/${encodeURIComponent(serviceSid())}/${path}`;

    let response;
    try {
        response = await fetch(url, {
            method: "POST",
            headers: {
                Authorization: authHeader(),
                "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams(fields).toString(),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
    } catch (err) {
        // DNS failure, TLS problem, timeout — Twilio is unreachable.
        throw new TwilioVerifyError(`Twilio unreachable: ${err.name}`, { status: 503 });
    }

    const body = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new TwilioVerifyError(
            // body.message is Twilio's own wording — kept for server logs
            // only. It must never be forwarded to a client verbatim.
            body.message || `Twilio responded ${response.status}`,
            { status: response.status, code: body.code ?? null }
        );
    }

    return body;
};

/**
 * Asks Twilio to send a verification SMS.
 *
 * @param {string} phoneE164 already normalized and validated by the caller
 * @param {"en"|"ka"} [locale] language of the SMS template
 * @returns {Promise<{ sid: string, status: string }>}
 * @throws {TwilioVerifyError}
 */
const sendVerification = async (phoneE164, locale = "en") => {
    const body = await post("Verifications", {
        To: phoneE164,
        Channel: "sms",
        // Twilio uses "ka" for Georgian; anything unknown falls back to
        // the service default rather than failing the send.
        Locale: locale === "ka" ? "ka" : "en"
    });
    return { sid: body.sid, status: body.status };
};

/**
 * Checks a code the user typed. Returns `approved: true` only when Twilio
 * itself says so — this is the single point where a verification can
 * succeed, and it lives on the server.
 *
 * A 404 means the verification no longer exists: it expired, or it was
 * already consumed, or it was burned after too many wrong guesses. That's
 * a normal outcome, not an error, so it resolves rather than throwing.
 *
 * @param {string} phoneE164
 * @param {string} code
 * @returns {Promise<{ approved: boolean, expired: boolean }>}
 * @throws {TwilioVerifyError}
 */
const checkVerification = async (phoneE164, code) => {
    try {
        const body = await post("VerificationCheck", { To: phoneE164, Code: code });
        return { approved: body.status === "approved" && body.valid === true, expired: false };
    } catch (err) {
        if (err instanceof TwilioVerifyError && err.status === 404) {
            return { approved: false, expired: true };
        }
        throw err;
    }
};

module.exports = {
    isConfigured,
    sendVerification,
    checkVerification,
    TwilioVerifyError
};
