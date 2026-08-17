const express = require("express");
const rateLimit = require("express-rate-limit");
const { googleOauthMobile, phoneFirebaseAuth } = require("../controllers/oauth.controller");
const {
    requestEmailCode,
    verifyEmailCode
} = require("../controllers/auth.controller");
const { sendPhoneCode, verifyPhoneCode } = require("../controllers/phoneAuth.controller");

const router = express.Router();

// Every SMS costs money and lands on somebody's phone, so the send
// endpoint gets a tighter per-IP cap than the shared auth limiter in
// app.js. This is the IP half of the defence; the per-number half lives
// in utils/verificationGuard.util.js and both must pass.
const smsSendLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 8,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many attempts. Please wait a few minutes before trying again."
    }
});

// Checking a code is cheap but is the brute-force surface, so it gets a
// higher ceiling than sending and a lower one than the rest of the API.
const smsVerifyLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many attempts. Please wait a few minutes before trying again."
    }
});

router.post("/google/mobile", googleOauthMobile);
// Legacy: Firebase on-device phone sign-in. Superseded by the Twilio
// Verify routes below but kept so builds still in the wild keep working.
router.post("/phone/firebase", phoneFirebaseAuth);
router.post("/phone/send-code", smsSendLimiter, sendPhoneCode);
router.post("/phone/verify", smsVerifyLimiter, verifyPhoneCode);
router.post("/email/request-code", requestEmailCode);
router.post("/email/verify", verifyEmailCode);

module.exports = router;
