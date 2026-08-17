const test = require("node:test");
const assert = require("node:assert/strict");

const { sendVerification, isConfigured } = require("../utils/twilio.util");

// These tests intercept global fetch, so nothing here touches the network
// or needs real credentials — they assert the shape of the request we
// build, which is where the Locale bug lived.

const withStubbedFetch = async (handler, run) => {
    const realFetch = global.fetch;
    const realEnv = {
        sid: process.env.TWILIO_ACCOUNT_SID,
        token: process.env.TWILIO_AUTH_TOKEN,
        service: process.env.TWILIO_VERIFY_SERVICE_SID
    };
    process.env.TWILIO_ACCOUNT_SID = "AC_test";
    process.env.TWILIO_AUTH_TOKEN = "token_test";
    process.env.TWILIO_VERIFY_SERVICE_SID = "VA_test";
    global.fetch = handler;
    try {
        return await run();
    } finally {
        global.fetch = realFetch;
        process.env.TWILIO_ACCOUNT_SID = realEnv.sid;
        process.env.TWILIO_AUTH_TOKEN = realEnv.token;
        process.env.TWILIO_VERIFY_SERVICE_SID = realEnv.service;
    }
};

/** Captures the form body of the single request sendVerification makes. */
const captureBody = async (locale) => {
    let captured = null;
    await withStubbedFetch(
        async (url, options) => {
            captured = new URLSearchParams(options.body);
            return new Response(JSON.stringify({ sid: "VE1", status: "pending" }), {
                status: 201,
                headers: { "Content-Type": "application/json" }
            });
        },
        () => sendVerification("+995599123456", locale)
    );
    return captured;
};

test("isConfigured requires all three secrets", async () => {
    await withStubbedFetch(
        async () => new Response("{}"),
        async () => {
            assert.equal(isConfigured(), true);
            const saved = process.env.TWILIO_VERIFY_SERVICE_SID;
            delete process.env.TWILIO_VERIFY_SERVICE_SID;
            assert.equal(isConfigured(), false);
            process.env.TWILIO_VERIFY_SERVICE_SID = saved;
        }
    );
});

test("always sends the number and the SMS channel", async () => {
    const body = await captureBody("en");
    assert.equal(body.get("To"), "+995599123456");
    assert.equal(body.get("Channel"), "sms");
});

test("passes through a locale Twilio supports", async () => {
    assert.equal((await captureBody("en")).get("Locale"), "en");
    assert.equal((await captureBody("ru")).get("Locale"), "ru");
    assert.equal((await captureBody("pt-BR")).get("Locale"), "pt-BR");
});

test("omits Georgian rather than sending it", async () => {
    // Twilio has no Georgian template and rejects the WHOLE request with
    // error 60200 on an unsupported Locale — it does not fall back. The
    // app's own UI is en/ka, so this is the path most Amcar users take.
    const body = await captureBody("ka");
    assert.equal(body.has("Locale"), false, "ka must not reach Twilio");
    assert.equal(body.get("To"), "+995599123456", "the send must still happen");
});

test("omits any other unsupported or junk locale", async () => {
    for (const locale of ["", undefined, null, "xx", "KA", "en_US", "klingon"]) {
        const body = await captureBody(locale);
        assert.equal(body.has("Locale"), false, `${locale} must not reach Twilio`);
    }
});
