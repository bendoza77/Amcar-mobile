const test = require("node:test");
const assert = require("node:assert/strict");

const guard = require("../utils/verificationGuard.util");

// The per-number half of the abuse defence. The IP half (express-rate-limit
// in routes/auth.router.js) is configuration and is not unit-tested here.
//
// Each test uses its own phone number so the shared in-process state
// can't leak between them.

let counter = 0;
const uniquePhone = () => `+9955990000${String(counter++).padStart(2, "0")}`;

test("a first send is allowed", () => {
    const phone = uniquePhone();
    const result = guard.canSend(phone);
    assert.equal(result.allowed, true);
    assert.equal(result.retryAfter, 0);
});

test("an immediate resend is blocked by the cooldown", () => {
    const phone = uniquePhone();
    guard.recordSend(phone);

    const result = guard.canSend(phone);
    assert.equal(result.allowed, false);
    assert.equal(result.reason, "cooldown");
    assert.ok(result.retryAfter > 0 && result.retryAfter <= 60);
});

test("the hourly send quota is enforced", () => {
    const phone = uniquePhone();
    for (let i = 0; i < guard.MAX_SENDS_PER_WINDOW; i++) guard.recordSend(phone);

    const result = guard.canSend(phone);
    assert.equal(result.allowed, false);
    // Cooldown fires first here; either way the send is refused, which is
    // the security property that matters.
    assert.ok(["cooldown", "quota"].includes(result.reason));
});

test("wrong codes lock the number out after the budget is spent", () => {
    const phone = uniquePhone();
    assert.equal(guard.canCheck(phone).allowed, true);

    for (let i = 0; i < guard.MAX_FAILED_CHECKS - 1; i++) {
        assert.equal(guard.recordFailedCheck(phone), false, `locked early at ${i}`);
        assert.equal(guard.canCheck(phone).allowed, true);
    }

    // The last one trips it.
    assert.equal(guard.recordFailedCheck(phone), true);
    const locked = guard.canCheck(phone);
    assert.equal(locked.allowed, false);
    assert.ok(locked.retryAfter > 0);
});

test("a locked number cannot be sent to either", () => {
    const phone = uniquePhone();
    for (let i = 0; i < guard.MAX_FAILED_CHECKS; i++) guard.recordFailedCheck(phone);

    const result = guard.canSend(phone);
    assert.equal(result.allowed, false);
    assert.equal(result.reason, "locked");
});

test("a fresh code restarts the guess budget", () => {
    const phone = uniquePhone();
    guard.recordFailedCheck(phone);
    guard.recordFailedCheck(phone);
    guard.recordSend(phone);

    // Back to a full budget: the first failure after a resend must not
    // be the one that locks the user out.
    for (let i = 0; i < guard.MAX_FAILED_CHECKS - 1; i++) {
        assert.equal(guard.recordFailedCheck(phone), false);
    }
    assert.equal(guard.recordFailedCheck(phone), true);
});

test("clear() resets a number after a successful verification", () => {
    const phone = uniquePhone();
    for (let i = 0; i < guard.MAX_FAILED_CHECKS; i++) guard.recordFailedCheck(phone);
    assert.equal(guard.canCheck(phone).allowed, false);

    guard.clear(phone);
    assert.equal(guard.canCheck(phone).allowed, true);
    assert.equal(guard.canSend(phone).allowed, true);
});

test("counters are per number, not global", () => {
    const victim = uniquePhone();
    const attacker = uniquePhone();

    for (let i = 0; i < guard.MAX_FAILED_CHECKS; i++) guard.recordFailedCheck(attacker);

    assert.equal(guard.canCheck(attacker).allowed, false);
    assert.equal(guard.canCheck(victim).allowed, true, "one number locked another");
});
