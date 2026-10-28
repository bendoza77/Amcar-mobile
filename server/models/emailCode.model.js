const mongoose = require("mongoose");

/**
 * A sign-in code that has been emailed and not used yet.
 *
 * Codes used to be written onto the user document, which meant asking for
 * one CREATED a user — every mistyped address, every abandoned sign-in and
 * every address someone else typed left a nameless, never-verified account
 * behind for good. They live here instead, so the users collection only
 * ever holds people who proved an address or a number. A row is consumed
 * by a correct code, burned by too many wrong ones, and swept by MongoDB
 * once it expires, so nothing accumulates.
 */
const emailCodeSchema = new mongoose.Schema(
    {
        email: {
            type: String,
            required: true,
            trim: true,
            lowercase: true
        },
        code: {
            type: Number,
            required: true
        },
        // Wrong guesses against this code. 4 digits are 10,000
        // combinations, so the code is burned after MAX_OTP_ATTEMPTS.
        attempts: {
            type: Number,
            default: 0
        },
        expiresAt: {
            type: Date,
            required: true
        }
    },
    { collection: "emailcodes", versionKey: false }
);

// One live code per address: asking again replaces it.
emailCodeSchema.index({ email: 1 }, { unique: true });
// MongoDB removes a row once expiresAt passes. Its sweep only runs about
// once a minute, so the controller still checks expiry itself.
emailCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const EmailCode = mongoose.model("EmailCode", emailCodeSchema);

module.exports = EmailCode;
