const test = require("node:test");
const assert = require("node:assert/strict");

const { SERVICE_PATTERNS } = require("../utils/servicePatterns.util");

// The map's filter chips hit GET /mechanics?service=<key>, which filters
// with these patterns. client/tests/mechanicFilter.test.mjs asserts the
// same table against the app's copy (which the catalogue filters with);
// if the two ever diverge, one of the suites fails.
//
// Run with: npm test   (in server/)

const GEORGIAN = {
    oil: "ზეთის შეცვლა",
    tires: "ვულკანიზაცია",
    carWash: "ავტოსამრეცხაო",
    selfWash: "თვითრეცხვა",
    diagnostics: "კომპიუტერული დიაგნოსტიკა",
    brakes: "მუხრუჭების შეკეთება",
    suspension: "სავალი ნაწილის შეკეთება",
    engine: "ძრავის კაპიტალური შეკეთება",
    transmission: "გადაცემათა კოლოფის შეკეთება",
    electrics: "ავტოელექტრიკოსი",
    battery: "აკუმულატორის დატენვა",
    ac: "კონდიციონერის დატენვა",
    body: "ძარის სამუშაოები",
    detailing: "სალონის ქიმწმენდა",
    glass: "საქარე მინის შეცვლა",
    exhaust: "მაყუჩის შეკეთება",
    gas: "გაზის მოწყობილობის დაყენება",
    towing: "ევაკუატორის მომსახურება",
    inspection: "ტექდათვალიერება"
};

const EXPECTED_ALSO = { selfWash: ["carWash"] };

const keys = Object.keys(SERVICE_PATTERNS);
const keysMatching = (text) => keys.filter((key) => SERVICE_PATTERNS[key].test(text));

test("every chip has a Georgian fixture and matches it", () => {
    assert.deepEqual(Object.keys(GEORGIAN), keys);
    for (const key of keys) {
        assert.ok(SERVICE_PATTERNS[key].test(GEORGIAN[key]), `${key} misses "${GEORGIAN[key]}"`);
    }
});

test("each Georgian service line lands on its own chip and no other", () => {
    for (const key of keys) {
        const expected = [key, ...(EXPECTED_ALSO[key] || [])].sort();
        assert.deepEqual(keysMatching(GEORGIAN[key]).sort(), expected, GEORGIAN[key]);
    }
});

test("stems that start unrelated words do not set off the wrong chip", () => {
    assert.deepEqual(keysMatching("ძრავის ზეთის შეცვლა"), ["oil"]);
    assert.deepEqual(keysMatching("ძრავის რეცხვა"), ["carWash"]);
    assert.deepEqual(keysMatching("სავალდებულო ტექდათვალიერება"), ["inspection"]);
    assert.ok(!SERVICE_PATTERNS.glass.test("ალუმინის დისკები"));
    assert.ok(!SERVICE_PATTERNS.glass.test("მინდელის ქ. 7"));
});

// Mongo runs these through PCRE, which does not understand JavaScript's
// \uXXXX escapes — a pattern written that way would silently never match.
test("patterns carry literal Georgian, never \\u escapes", () => {
    for (const key of keys) {
        assert.ok(!/\\u[0-9a-f]{4}/i.test(SERVICE_PATTERNS[key].source), key);
    }
});
