const test = require("node:test");
const assert = require("node:assert/strict");

const {
    normalizeGeorgianPhone,
    isValidGeorgianPhone,
    maskPhone
} = require("../utils/phone.util");

// The AUTHORITATIVE validation. client/tests/phone.test.mjs asserts the
// same cases against the app's mirror of these rules; if the two ever
// diverge, one of the suites fails.
//
// Run with: npm test   (in server/)

test("accepts a canonical E.164 Georgian mobile", () => {
    assert.equal(normalizeGeorgianPhone("+995599123456"), "+995599123456");
    assert.equal(isValidGeorgianPhone("+995599123456"), true);
});

test("normalizes every shape a client might send", () => {
    const expected = "+995599123456";
    for (const input of [
        "+995599123456",
        "995599123456",
        "00995599123456",
        "599123456",
        "0599123456",
        "+995 599 12 34 56",
        "+995 (599) 12-34-56",
        "  599 123 456  ",
        "+995.599.123.456"
    ]) {
        assert.equal(normalizeGeorgianPhone(input), expected, `failed on ${input}`);
    }
});

test("rejects the wrong country code", () => {
    assert.equal(normalizeGeorgianPhone("+374599123456"), null);
    assert.equal(normalizeGeorgianPhone("+79991234567"), null);
    assert.equal(normalizeGeorgianPhone("+14155550100"), null);
});

test("rejects numbers that are too short or too long", () => {
    assert.equal(normalizeGeorgianPhone("+99559912345"), null);
    assert.equal(normalizeGeorgianPhone("+9955991234567"), null);
    assert.equal(normalizeGeorgianPhone("599"), null);
    assert.equal(normalizeGeorgianPhone(""), null);
});

test("rejects Georgian landlines — they cannot receive an SMS", () => {
    assert.equal(normalizeGeorgianPhone("+995322123456"), null);
    assert.equal(normalizeGeorgianPhone("+995431123456"), null);
});

test("rejects letters rather than stripping them", () => {
    // Stripping would send the code to a DIFFERENT number than the user
    // asked for, so malformed input has to fail.
    assert.equal(normalizeGeorgianPhone("+99559912E456"), null);
    assert.equal(normalizeGeorgianPhone("five nine nine"), null);
    assert.equal(normalizeGeorgianPhone("++995599123456"), null);
});

test("rejects non-string input, including NoSQL operator objects", () => {
    // A JSON body can carry {"phone": {"$ne": null}}. It must never reach
    // a query as an operator.
    assert.equal(normalizeGeorgianPhone({ $ne: null }), null);
    assert.equal(normalizeGeorgianPhone({ $gt: "" }), null);
    assert.equal(normalizeGeorgianPhone(["+995599123456"]), null);
    assert.equal(normalizeGeorgianPhone(995599123456), null);
    assert.equal(normalizeGeorgianPhone(null), null);
    assert.equal(normalizeGeorgianPhone(undefined), null);
});

test("maskPhone never leaks the middle digits", () => {
    const masked = maskPhone("+995599123456");
    assert.equal(masked, "+995 5** *** *56");
    assert.ok(!masked.includes("99123"));
    assert.equal(maskPhone("garbage"), "unknown");
    assert.equal(maskPhone(null), "unknown");
});

test("normalization is idempotent", () => {
    // The controller normalizes on send and again on verify; both must
    // land on the same key or the guard counters would not line up.
    const once = normalizeGeorgianPhone("599 12 34 56".replace(/\s/g, ""));
    assert.equal(normalizeGeorgianPhone(once), once);
});
