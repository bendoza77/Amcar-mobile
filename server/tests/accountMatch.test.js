const test = require("node:test");
const assert = require("node:assert/strict");

const {
    normalizeEmail,
    hasOtherSignIn,
    emailOwnership,
    isAbandonedSignup
} = require("../utils/accountMatch.util");

// Which account a proven email or phone signs into. These pin the rules
// the product asked for: an address that already has an account signs
// into it, an address that has none gets a new one, and an email account
// and a phone account stay two accounts — what one person typed into a
// profile field never decides it.
//
// Run with: npm test   (in server/)

const emailAccount = { email: "a@b.ge", emailVerified: true, provider: "email" };
const phoneAccount = {
    phone: "+995599123456",
    phoneE164: "+995599123456",
    phoneVerified: true,
    provider: "phone",
    providerId: "+995599123456",
    fullname: "ნინო"
};
// What the old email flow left behind when a code was asked for and
// never entered: an address and nothing else.
const abandoned = { email: "typo@gmakl.com", emailVerified: false, provider: null, fullname: null, role: "client", favorites: [] };

test("addresses are compared lowercased and trimmed; non-strings are nothing", () => {
    assert.equal(normalizeEmail("  Nino@Gmail.COM "), "nino@gmail.com");
    assert.equal(normalizeEmail({ $ne: "" }), "");
    assert.equal(normalizeEmail(undefined), "");
});

test("nobody holds the address: the prover gets a new account", () => {
    assert.equal(emailOwnership(null), "none");
});

test("a verified address signs into its account", () => {
    assert.equal(emailOwnership(emailAccount), "signIn");
    // Even on an account that ALSO signs in by phone: both were proven.
    assert.equal(emailOwnership({ ...phoneAccount, email: "n@b.ge", emailVerified: true }), "signIn");
});

test("an address that is an account's only way in signs into it", () => {
    // An email account that changed its address in the profile, and a
    // sign-up the old flow left half-finished, have no other door.
    assert.equal(emailOwnership({ ...emailAccount, emailVerified: false }), "signIn");
    assert.equal(emailOwnership(abandoned), "signIn");
});

test("an address typed into a phone account's profile is not a way into it", () => {
    const claim = { ...phoneAccount, email: "someone@else.ge", emailVerified: false };
    assert.equal(emailOwnership(claim), "release");
    // Legacy Firebase accounts sign in by phone too, without phoneE164.
    assert.equal(
        emailOwnership({ provider: "phone", phone: "+995599123456", email: "x@y.ge", emailVerified: false }),
        "release"
    );
    // And a Google account's unverified address is not Google's to vouch for.
    assert.equal(
        emailOwnership({ provider: "google", providerId: "1234567890", email: "x@y.ge", emailVerified: false }),
        "release"
    );
});

test("other sign-in methods are the proven ones, not profile fields", () => {
    assert.equal(hasOtherSignIn(phoneAccount), true);
    assert.equal(hasOtherSignIn({ provider: "google", providerId: "123" }), true);
    assert.equal(hasOtherSignIn(emailAccount), false);
    // A contact number typed into an email account is not a way in.
    assert.equal(hasOtherSignIn({ ...emailAccount, phone: "+995599123456" }), false);
    assert.equal(hasOtherSignIn(null), false);
});

test("only a never-finished sign-up counts as abandoned", () => {
    assert.equal(isAbandonedSignup(abandoned), true);
    // Anything that finished a sign-in, or holds anything, is kept.
    assert.equal(isAbandonedSignup(emailAccount), false);
    assert.equal(isAbandonedSignup(phoneAccount), false);
    assert.equal(isAbandonedSignup({ ...abandoned, fullname: "ნინო" }), false);
    assert.equal(isAbandonedSignup({ ...abandoned, favorites: ["m1"] }), false);
    assert.equal(isAbandonedSignup({ ...abandoned, role: "mechanic" }), false);
    assert.equal(isAbandonedSignup({ ...abandoned, expoPushToken: "ExponentPushToken[x]" }), false);
    // The unnamed legacy phone account: a provider means a sign-in finished.
    assert.equal(isAbandonedSignup({ provider: "phone", phone: "+995599123456" }), false);
    assert.equal(isAbandonedSignup(null), false);
});
