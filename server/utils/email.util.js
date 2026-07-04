// OTP email delivery via Resend's HTTPS API.
//
// We send over HTTPS (api.resend.com:443) rather than SMTP because cloud
// hosts like Render block outbound SMTP ports (25/465/587), which made the
// old nodemailer/Gmail path hang and fail on the deployed server. HTTPS is
// never blocked, so this works both locally and on Render.

const RESEND_API_URL = "https://api.resend.com/emails";

// Resend won't send from an unverified address. Until you verify your own
// domain in the Resend dashboard, you must use their shared sender
// `onboarding@resend.dev` — and it can only deliver to the email you signed
// up to Resend with. To send OTPs to ANY user, verify a domain and set
// RESEND_FROM to an address on it (e.g. "Amcar <noreply@yourdomain.com>").
const DEFAULT_FROM = "Amcar <onboarding@resend.dev>";
const FROM = process.env.RESEND_FROM || DEFAULT_FROM;

// The shared `onboarding@resend.dev` sender can ONLY deliver to the email
// the Resend account was registered with — every other recipient is
// rejected. That is why, until a domain is verified, codes appear to
// "only send to one address". Warn loudly at boot so the fix (verify a
// domain in Resend and set RESEND_FROM) is obvious in the logs.
if (process.env.RESEND_API_KEY && FROM === DEFAULT_FROM) {
    console.warn(
        "[email] Using Resend's shared sender (onboarding@resend.dev). " +
        "It only delivers to your own Resend account email — OTPs to other " +
        "users will fail. Verify a domain in Resend and set RESEND_FROM."
    );
}

const isConfigured = () => Boolean(process.env.RESEND_API_KEY);

const sendOtpEmail = async (to, code) => {
    const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;background:#F8FAFC;padding:32px">
        <div style="max-width:440px;margin:0 auto;background:#FFFFFF;border-radius:16px;padding:32px;border:1px solid #E5E7EB">
            <h2 style="margin:0 0 8px;color:#111827">Amcar</h2>
            <p style="margin:0 0 24px;color:#6B7280;font-size:14px">
                Use this code to sign in. It expires in 10 minutes.
            </p>
            <div style="text-align:center;background:#EFF4FF;border-radius:12px;padding:20px">
                <span style="font-size:36px;font-weight:700;letter-spacing:12px;color:#2563EB">${code}</span>
            </div>
            <p style="margin:24px 0 0;color:#9CA3AF;font-size:12px">
                If you didn't request this code, you can safely ignore this email.
            </p>
        </div>
    </div>`;

    const payload = JSON.stringify({
        from: FROM,
        to: [to],
        subject: `${code} is your Amcar code`,
        text: `Your Amcar verification code is ${code}. It expires in 10 minutes.`,
        html
    });

    // One retry on a transient network/timeout: mobile OTP is latency
    // sensitive, so a short 8 s cap plus a single quick retry delivers
    // faster (and more reliably) than one long 15 s attempt.
    let lastErr;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const res = await fetch(RESEND_API_URL, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
                    "Content-Type": "application/json"
                },
                body: payload,
                signal: AbortSignal.timeout(8_000)
            });

            if (res.ok) return;

            // Surface Resend's error body (bad key, unverified recipient…).
            const detail = await res.text().catch(() => "");
            // A rejected recipient (403 on the shared sender) is a
            // configuration problem — retrying won't help, so fail now
            // with an actionable message.
            if (res.status === 403 || res.status === 422) {
                throw new Error(
                    `Resend rejected the recipient (${res.status}): ${detail}. ` +
                    "Verify a sending domain in Resend and set RESEND_FROM to send to any address."
                );
            }
            lastErr = new Error(`Resend API ${res.status}: ${detail}`);
            // 4xx (other than the above) won't succeed on retry either.
            if (res.status >= 400 && res.status < 500) throw lastErr;
        } catch (err) {
            lastErr = err;
            // Don't retry a definitive rejection we already classified.
            if (/Resend rejected|Resend API 4/.test(err.message)) throw err;
        }
    }
    throw lastErr || new Error("Email delivery failed.");
};

module.exports = { sendOtpEmail, isConfigured };
