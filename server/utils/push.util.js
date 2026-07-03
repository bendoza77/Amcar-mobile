/**
 * Sends push notifications through Expo's push service.
 * Tokens look like ExponentPushToken[xxxx]; invalid ones are skipped.
 *
 * Expo answers each chunk with a ticket per message; tickets flagged
 * DeviceNotRegistered mean the app was uninstalled (or the token was
 * revoked), so those tokens are nulled out — otherwise the token list
 * only ever grows and every send fans out to dead devices.
 */
const User = require("../models/user.model");

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const CHUNK_SIZE = 100;

const sendPushNotifications = async (tokens, { title, body, data }) => {
    const valid = tokens.filter((t) => typeof t === "string" && t.startsWith("ExponentPushToken"));
    if (valid.length === 0) return;

    const messages = valid.map((to) => ({
        to,
        sound: "default",
        title,
        body,
        data: data || {}
    }));

    const deadTokens = [];

    for (let i = 0; i < messages.length; i += CHUNK_SIZE) {
        const chunk = messages.slice(i, i + CHUNK_SIZE);
        try {
            const res = await fetch(EXPO_PUSH_URL, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(chunk)
            });
            // Tickets come back in the same order as the chunk's messages.
            const tickets = (await res.json())?.data;
            if (Array.isArray(tickets)) {
                tickets.forEach((ticket, j) => {
                    if (ticket?.details?.error === "DeviceNotRegistered") {
                        deadTokens.push(chunk[j].to);
                    }
                });
            }
        } catch (err) {
            // Push failures must never break the API request that triggered them.
            console.error("Expo push failed:", err.message);
        }
    }

    if (deadTokens.length) {
        await User.updateMany(
            { expoPushToken: { $in: deadTokens } },
            { expoPushToken: null }
        ).catch((err) => console.error("Push token cleanup failed:", err.message));
    }
};

module.exports = { sendPushNotifications };
