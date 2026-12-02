const mongoose = require("mongoose");
const Mechanic = require("../models/mechanic.model");
const ProfileView = require("../models/profileView.model");
const catchAsync = require("../utils/catchAsync.util");
const AppError = require("../utils/AppError.util");
const { persistMechanicPhotos, withLiveOpen } = require("./mechanic.controller");
const { buildOwnerPayload, MAX_PER_OWNER } = require("../utils/ownerAutoservice.util");
const { announceMechanicChange } = require("../utils/mechanicEvents.util");

/**
 * "My autoservices" — an autoservice owner managing their own shops from
 * the app. Routes: routes/owner.router.js (protect + ownerOnly).
 *
 * They are ordinary documents in the shared `mechanics` collection carrying
 * an `owner` reference, so a shop saved here is on the app's map, in its
 * catalogue and on the website the moment the write lands — and one added
 * on the website is editable here, and the other way round. Every query is
 * filtered by `owner: req.user._id`: an owner can see and change only
 * their own, and asking for someone else's is indistinguishable from
 * asking for one that doesn't exist (404).
 *
 * Errors carry a stable `code` (AppError's third argument) that the app
 * maps to its own Georgian / English copy; the English message is for logs.
 */

const VIEW_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

const ERROR_MESSAGES = {
    NAME_REQUIRED: "Please enter the autoservice's name.",
    ADDRESS_REQUIRED: "Please enter the address.",
    INVALID_PHONE: "Please enter a 9-digit phone number.",
    COORDINATE_REQUIRED: "Please mark the location on the map.",
    PHOTO_REQUIRED: "Please add at least one photo.",
    TOO_MANY_PHOTOS: "At most 4 photos.",
    SERVICE_REQUIRED: "Please add at least one service.",
    HOURS_REQUIRED: "Please add the working hours.",
    LIMIT_REACHED: `An account can manage at most ${MAX_PER_OWNER} autoservices.`,
    BAD_PHOTO: "One of the photos can't be used. Please pick it again."
};

const fail = (code, status = 400) => {
    const err = new AppError(ERROR_MESSAGES[code] || "Invalid request.", status);
    err.code = code;
    return err;
};

/**
 * Cloudinary account the app and the website both upload into. Photos
 * already stored are kept only if they are this account's (or were
 * already on the record) — an owner must not be able to point the public
 * profile at an arbitrary URL.
 */
const CLOUD_NAME = (() => {
    if (process.env.CLOUDINARY_CLOUD_NAME) return process.env.CLOUDINARY_CLOUD_NAME;
    const match = /@([^/?#]+)/.exec(process.env.CLOUDINARY_URL || "");
    return match ? match[1] : null;
})();

const isOurCloudinaryUrl = (url) =>
    Boolean(CLOUD_NAME) && url.startsWith(`https://res.cloudinary.com/${CLOUD_NAME}/`);

/**
 * Keeps already-stored photos only when they are ours, then uploads the
 * fresh (base64) ones. Order is preserved: the first photo is the cover.
 *
 * @param {string[]} images from buildOwnerPayload
 * @param {string[]} [current] the record's photos before this edit
 */
const resolvePhotos = async (images, current = []) => {
    const known = new Set(current);
    for (const entry of images) {
        const isUrl = /^https?:\/\//i.test(entry);
        if (isUrl && !known.has(entry) && !isOurCloudinaryUrl(entry)) throw fail("BAD_PHOTO");
        // A legacy "/uploads/..." path is acceptable only if it was already
        // there; persistMechanicPhotos would otherwise keep it verbatim.
        // (Length-gated: base64 photo data can contain "/" and, in theory,
        // that substring — a real path is a few dozen characters.)
        if (!isUrl && entry.length < 300 && entry.includes("/uploads/") && !known.has(entry)) {
            throw fail("BAD_PHOTO");
        }
    }
    try {
        return await persistMechanicPhotos(null, images);
    } catch (err) {
        if (err instanceof AppError && err.statusCode < 500) {
            const bad = fail("BAD_PHOTO", err.statusCode);
            bad.message = err.message;
            throw bad;
        }
        throw err;
    }
};

/** Unique-device view counts per autoservice: all-time and last 30 days. */
const viewStats = async (ids) => {
    if (!ids.length) return new Map();
    const since = new Date(Date.now() - VIEW_WINDOW_MS);
    const rows = await ProfileView.aggregate([
        { $match: { mechanic: { $in: ids } } },
        {
            $group: {
                _id: "$mechanic",
                total: { $sum: 1 },
                last30: { $sum: { $cond: [{ $gte: ["$createdAt", since] }, 1, 0] } }
            }
        }
    ]);
    return new Map(rows.map((r) => [String(r._id), { total: r.total, last30: r.last30 }]));
};

/** The owner's view of one of their own records. */
const OWNER_SELECT = "-comments -location -__v";

const isValidId = (id) => mongoose.isValidObjectId(id);

/** GET /owner/autoservices — newest first, each with its view counts. */
const listMine = catchAsync(async (req, res) => {
    const items = await Mechanic.find({ owner: req.user._id })
        .sort({ createdAt: -1 })
        .select(OWNER_SELECT)
        .lean();
    const stats = await viewStats(items.map((m) => m._id));
    res.set("Cache-Control", "no-store");
    return res.json({
        success: true,
        autoservices: items.map((m) => ({
            ...withLiveOpen(m),
            views: stats.get(String(m._id)) || { total: 0, last30: 0 }
        })),
        limit: MAX_PER_OWNER
    });
});

/** GET /owner/autoservices/:id */
const getMine = catchAsync(async (req, res, next) => {
    const { id } = req.params;
    if (!isValidId(id)) return next(new AppError("Autoservice not found.", 404));
    const m = await Mechanic.findOne({ _id: id, owner: req.user._id }).select(OWNER_SELECT).lean();
    if (!m) return next(new AppError("Autoservice not found.", 404));
    const stats = await viewStats([m._id]);
    res.set("Cache-Control", "no-store");
    return res.json({
        success: true,
        autoservice: { ...withLiveOpen(m), views: stats.get(String(m._id)) || { total: 0, last30: 0 } }
    });
});

/** POST /owner/autoservices */
const createMine = catchAsync(async (req, res, next) => {
    const built = buildOwnerPayload(req.body);
    if (built.error) return next(fail(built.error));

    const count = await Mechanic.countDocuments({ owner: req.user._id });
    if (count >= MAX_PER_OWNER) return next(fail("LIMIT_REACHED"));

    const { payload } = built;
    payload.images = await resolvePhotos(payload.images);
    payload.image = payload.images[0] || null;

    const mechanic = await Mechanic.create({ ...payload, owner: req.user._id });
    console.log(JSON.stringify({ audit: "autoservice.create", user: String(req.user._id), id: String(mechanic._id) }));

    announceMechanicChange(req, mechanic._id, "created");
    const out = withLiveOpen(mechanic.toObject());
    delete out.comments;
    delete out.location;
    delete out.__v;
    return res.status(201).json({
        success: true,
        autoservice: { ...out, views: { total: 0, last30: 0 } }
    });
});

/** PUT /owner/autoservices/:id — the whole form, as on create. */
const updateMine = catchAsync(async (req, res, next) => {
    const { id } = req.params;
    if (!isValidId(id)) return next(new AppError("Autoservice not found.", 404));

    const built = buildOwnerPayload(req.body);
    if (built.error) return next(fail(built.error));

    const current = await Mechanic.findOne({ _id: id, owner: req.user._id }).select("images image").lean();
    if (!current) return next(new AppError("Autoservice not found.", 404));

    const { payload } = built;
    payload.images = await resolvePhotos(payload.images, [
        ...(current.images || []),
        ...(current.image ? [current.image] : [])
    ]);
    payload.image = payload.images[0] || null;

    // The model's findOneAndUpdate hook mirrors `coordinate` into the
    // GeoJSON `location` the map's $geoNear runs on.
    const mechanic = await Mechanic.findOneAndUpdate(
        { _id: id, owner: req.user._id },
        { $set: payload },
        { new: true, runValidators: true }
    )
        .select(OWNER_SELECT)
        .lean();
    if (!mechanic) return next(new AppError("Autoservice not found.", 404));
    console.log(JSON.stringify({ audit: "autoservice.update", user: String(req.user._id), id }));

    announceMechanicChange(req, mechanic._id, "updated");
    const stats = await viewStats([mechanic._id]);
    return res.json({
        success: true,
        autoservice: { ...withLiveOpen(mechanic), views: stats.get(String(mechanic._id)) || { total: 0, last30: 0 } }
    });
});

/** DELETE /owner/autoservices/:id — the shop, its reviews and its view log. */
const deleteMine = catchAsync(async (req, res, next) => {
    const { id } = req.params;
    if (!isValidId(id)) return next(new AppError("Autoservice not found.", 404));
    const mechanic = await Mechanic.findOneAndDelete({ _id: id, owner: req.user._id });
    if (!mechanic) return next(new AppError("Autoservice not found.", 404));
    await ProfileView.deleteMany({ mechanic: mechanic._id });
    console.log(JSON.stringify({ audit: "autoservice.delete", user: String(req.user._id), id }));

    announceMechanicChange(req, mechanic._id, "deleted");
    return res.json({ success: true });
});

module.exports = { listMine, getMine, createMine, updateMine, deleteMine, viewStats };
