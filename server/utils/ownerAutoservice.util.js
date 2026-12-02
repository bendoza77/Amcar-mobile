/**
 * The autoservice-owner form, validated and normalized.
 *
 * Owners create and edit their own autoservices from the app (this server)
 * and from the website (its controllers/autoserviceController.js). Both
 * write the same `mechanics` documents, so the rules here MIRROR the
 * website's buildPayload field for field: what one client accepts, the
 * other must too, and both must produce the same shape.
 *
 * Required: name, address, a 9-digit Georgian phone, a coordinate, at least
 * one photo, one service and one opening-hours row — everything the
 * autoservice's profile shows. Rating, reviews and comments are never
 * writable here.
 *
 * Pure (no database, no uploads): tests/ownerAutoservice.test.js runs it
 * under plain Node. Photos come back as the raw strings sent; the
 * controller uploads the fresh ones and vets the stored ones.
 */

const MAX_PHOTOS = 4;
const MAX_SERVICES = 60;
const MAX_HOURS = 14;
const MAX_PER_OWNER = 10;

const str = (value, max) => String(value ?? "").trim().slice(0, max);

/** "599123456" from "+995 599 12-34-56", or "" when it isn't 9 digits. */
const localPhoneDigits = (raw) => {
    let digits = String(raw ?? "").replace(/\D/g, "");
    if (digits.startsWith("995")) digits = digits.slice(3);
    return digits.length === 9 ? digits : "";
};

const isLatLng = (lat, lng) =>
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    // (0, 0) is the null island every broken GPS read lands on — never a
    // real autoservice in Georgia.
    !(lat === 0 && lng === 0);

/**
 * @param {object} [body]
 * @returns {{ payload: object } | { error: string }}
 *   error is a stable code the app maps to its own copy:
 *   NAME_REQUIRED · ADDRESS_REQUIRED · INVALID_PHONE · COORDINATE_REQUIRED ·
 *   PHOTO_REQUIRED · TOO_MANY_PHOTOS · SERVICE_REQUIRED · HOURS_REQUIRED
 */
const buildOwnerPayload = (body = {}) => {
    const name = str(body.name, 120);
    const address = str(body.address, 200);
    // An icon NAME from the shared registry (the website's
    // data/serviceIcons.js; the app maps it to Ionicons). Anything that
    // isn't a plain identifier is dropped and the default applies.
    const icon = /^[A-Za-z0-9-]{1,40}$/.test(String(body.icon ?? "")) ? String(body.icon) : "";
    const phone = localPhoneDigits(body.phone);

    if (!name) return { error: "NAME_REQUIRED" };
    if (!address) return { error: "ADDRESS_REQUIRED" };
    if (!phone) return { error: "INVALID_PHONE" };

    const lat = Number(body.coordinate?.latitude);
    const lng = Number(body.coordinate?.longitude);
    if (!isLatLng(lat, lng)) return { error: "COORDINATE_REQUIRED" };

    const images = (Array.isArray(body.images) ? body.images : [])
        .filter((entry) => typeof entry === "string" && entry.trim())
        .map((entry) => entry.trim());
    if (images.length < 1) return { error: "PHOTO_REQUIRED" };
    if (images.length > MAX_PHOTOS) return { error: "TOO_MANY_PHOTOS" };

    const priceList = (Array.isArray(body.priceList) ? body.priceList : [])
        .filter((row) => row && str(row.service, 120))
        .slice(0, MAX_SERVICES)
        .map((row) => ({
            service: str(row.service, 120),
            price: str(row.price, 40),
            // Kept when an owner edits a record the Amcar team catalogued
            // on the website.
            serviceId: str(row.serviceId, 60),
            icon: str(row.icon, 60)
        }));
    if (priceList.length < 1) return { error: "SERVICE_REQUIRED" };

    const hours = (Array.isArray(body.hours) ? body.hours : [])
        .filter((row) => row && str(row.day, 40))
        .slice(0, MAX_HOURS)
        .map((row) => ({ day: str(row.day, 40), time: str(row.time, 40) || "Closed" }));
    if (hours.length < 1) return { error: "HOURS_REQUIRED" };

    return {
        payload: {
            name,
            address,
            // Only written when sent, so a blurb the Amcar team added on the
            // website isn't wiped by an owner's edit from the app.
            ...(body.description !== undefined
                ? { description: str(body.description, 400) || null }
                : {}),
            phone: phone.replace(/(\d{3})(\d{3})(\d{3})/, "$1 $2 $3"),
            ...(icon ? { icon } : {}),
            images,
            coordinate: { latitude: lat, longitude: lng },
            priceList,
            // `services` stays the flat list the filter chips search.
            services: priceList.map((row) => row.service),
            hours
        }
    };
};

module.exports = {
    buildOwnerPayload,
    localPhoneDigits,
    MAX_PHOTOS,
    MAX_PER_OWNER
};
