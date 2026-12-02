/**
 * Tells every client that an autoservice changed, so a shop an owner just
 * added, edited or removed shows (or disappears) everywhere at once.
 *
 *  1. App — `mechanic:changed { id, action }` over socket.io to every
 *     connected app. It carries no copy and raises no notification: the app
 *     only refetches its lists (AppServices → notifyMechanicsChanged). That
 *     is deliberately NOT `mechanic:new`, which pops a "new mechanic nearby"
 *     banner on every phone — fine for the Amcar team's curated additions,
 *     but an owner who saves, deletes and re-adds would be spamming the
 *     whole user base.
 *
 *  2. Website — its autoservice pages are pre-rendered and cached for an
 *     hour, and it rebuilds them when POSTed `/revalidate { id }` with a
 *     signed-in user's bearer token (the website's app/revalidate/route.js
 *     checks the token against its own API). When WEBSITE_URL is set, the
 *     owner's own token is forwarded there. That only works when the
 *     website API verifies this server's tokens — its USER_JWT_SECRET (or
 *     JWT_SECRET) must equal this server's JWT_SECRET, which is already
 *     what makes one session valid on both. Unset → skipped; the pages
 *     then refresh on their own within the hour.
 *
 * Fire-and-forget: the change itself already succeeded, so nothing here
 * may delay or fail the response.
 */

const WEBSITE_URL = (process.env.WEBSITE_URL || "").trim().replace(/\/+$/, "");

/**
 * @param {import("express").Request} req
 * @param {string} id the autoservice's id
 * @param {"created"|"updated"|"deleted"} action
 */
const announceMechanicChange = (req, id, action) => {
    try {
        req.app.get("io")?.emit("mechanic:changed", { id: String(id), action });
    } catch (err) {
        console.error("mechanic:changed emit failed:", err.message);
    }

    const auth = req.headers.authorization;
    if (!WEBSITE_URL || !auth) return;
    fetch(`${WEBSITE_URL}/revalidate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: auth },
        body: JSON.stringify({ id: String(id) }),
        signal: AbortSignal.timeout(8000)
    })
        .then((res) => {
            if (!res.ok) console.warn(`[website] revalidate answered ${res.status}`);
        })
        .catch((err) => console.warn("[website] revalidate failed:", err.message));
};

module.exports = { announceMechanicChange };
