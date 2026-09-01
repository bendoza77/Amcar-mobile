const test = require("node:test");
const assert = require("node:assert/strict");

const {
    normalizeTravelMode,
    TRAVEL_MODES
} = require("../utils/directions.util");

/**
 * `mode` is user input that ends up in the Google Directions URL, and the
 * app now offers a walking route as well as a driving one. These pin the
 * two things that has to keep being true: only the modes we support reach
 * Google, and everything else — including nothing at all, which is what
 * every build already in the wild sends — is a driving route rather than
 * an error.
 */

test("accepts the supported travel modes", () => {
    assert.equal(normalizeTravelMode("driving"), "driving");
    assert.equal(normalizeTravelMode("walking"), "walking");
});

test("is case-insensitive", () => {
    assert.equal(normalizeTravelMode("WALKING"), "walking");
    assert.equal(normalizeTravelMode("Walking"), "walking");
});

test("falls back to driving for an absent mode", () => {
    // Every build shipped before walking mode existed sends no `mode`.
    assert.equal(normalizeTravelMode(undefined), "driving");
    assert.equal(normalizeTravelMode(null), "driving");
    assert.equal(normalizeTravelMode(""), "driving");
});

test("falls back to driving for modes we do not support", () => {
    // Real Google modes we deliberately do not offer...
    assert.equal(normalizeTravelMode("transit"), "driving");
    assert.equal(normalizeTravelMode("bicycling"), "driving");
    // ...and anything that is not a mode at all.
    assert.equal(normalizeTravelMode("driving&key=leak"), "driving");
    assert.equal(normalizeTravelMode(42), "driving");
    assert.equal(normalizeTravelMode({}), "driving");
    assert.equal(normalizeTravelMode(["walking"]), "walking"); // Array#toString
});

test("never returns a value outside the allow-list", () => {
    const inputs = [
        "driving",
        "walking",
        "transit",
        "",
        undefined,
        null,
        0,
        "../../etc/passwd",
        "walking%20"
    ];
    for (const input of inputs) {
        assert.ok(
            TRAVEL_MODES.includes(normalizeTravelMode(input)),
            `unexpected mode for ${JSON.stringify(input)}`
        );
    }
});
