const test = require("node:test");
const assert = require("node:assert/strict");

const {
    normalizeRole,
    roleScope,
    roleForNewAccount,
    isOwnerRole,
    canReview,
    isPromotableToAdmin
} = require("../utils/roles.util");

// One email / phone can hold a driver account AND an autoservice-owner
// account; the role picked at sign-in chooses which. These pin the rules
// both servers apply (the website's utils/verify.js roleFilter matches
// roleScope exactly).
//
// Run with: npm test   (in server/)

test("an absent role is a legacy build: unscoped, not a choice", () => {
    for (const raw of [undefined, null, ""]) {
        assert.equal(normalizeRole(raw), null);
        assert.deepEqual(roleScope(normalizeRole(raw)), {});
    }
    // …and it still creates the client it always did.
    assert.equal(roleForNewAccount(null), "client");
});

test("owner is accepted in the app's and the website's words", () => {
    assert.equal(normalizeRole("mechanic"), "mechanic");
    assert.equal(normalizeRole("owner"), "mechanic");
    assert.equal(normalizeRole("  Owner "), "mechanic");
    assert.equal(roleForNewAccount("mechanic"), "mechanic");
});

test("nobody can sign UP as admin, and junk is a client", () => {
    assert.equal(normalizeRole("admin"), "client");
    assert.equal(normalizeRole("client"), "client");
    assert.equal(normalizeRole("superuser"), "client");
    // An object in a JSON body must never reach a query as an operator.
    assert.equal(normalizeRole({ $ne: "client" }), "client");
    assert.equal(normalizeRole(["mechanic"]), "client");
});

test("the driver side includes admins and pre-role documents", () => {
    assert.deepEqual(roleScope("client"), { role: { $in: ["client", "admin", null] } });
    assert.deepEqual(roleScope("mechanic"), { role: "mechanic" });
});

test("owners manage autoservices; drivers do not", () => {
    assert.equal(isOwnerRole("mechanic"), true);
    assert.equal(isOwnerRole("admin"), true);
    assert.equal(isOwnerRole("client"), false);
    assert.equal(isOwnerRole(undefined), false);
});

test("owners cannot review, everyone else can", () => {
    assert.equal(canReview("mechanic"), false);
    assert.equal(canReview("client"), true);
    assert.equal(canReview("admin"), true);
    assert.equal(canReview(undefined), true);
});

test("only the driver-side account is ever promoted to admin", () => {
    assert.equal(isPromotableToAdmin("client"), true);
    assert.equal(isPromotableToAdmin(undefined), true);
    assert.equal(isPromotableToAdmin("mechanic"), false);
});
