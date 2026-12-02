const test = require("node:test");
const assert = require("node:assert/strict");

const { legacyIndexesToDrop } = require("../utils/roleIndexes.util");

// While a single-identity unique index exists, the second account of an
// email / phone (the other role's) fails with E11000. These pin when the
// server may retire one.
//
// Run with: npm test   (in server/)

test("drops every legacy index whose role-scoped replacement exists", () => {
    const names = [
        "_id_",
        "email_1",
        "phoneE164_1",
        "provider_1_providerId_1",
        "expoPushToken_1",
        "email_1_role_1",
        "phoneE164_1_role_1",
        "provider_1_providerId_1_role_1"
    ];
    assert.deepEqual(legacyIndexesToDrop(names).sort(), [
        "email_1",
        "phoneE164_1",
        "provider_1_providerId_1"
    ]);
});

test("never drops a legacy index before its replacement is built", () => {
    // e.g. the new index failed to build because of duplicate data
    const names = ["_id_", "email_1", "phoneE164_1", "phoneE164_1_role_1"];
    assert.deepEqual(legacyIndexesToDrop(names), ["phoneE164_1"]);
});

test("an already-migrated database needs nothing", () => {
    const names = ["_id_", "email_1_role_1", "phoneE164_1_role_1", "provider_1_providerId_1_role_1"];
    assert.deepEqual(legacyIndexesToDrop(names), []);
});

test("never touches unrelated indexes", () => {
    assert.deepEqual(legacyIndexesToDrop(["_id_", "expoPushToken_1"]), []);
});
