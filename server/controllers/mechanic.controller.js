const mongoose = require("mongoose");
const Mechanic = require("../models/mechanic.model");
const User = require("../models/user.model");
const ProfileView = require("../models/profileView.model");
const catchAsync = require("../utils/catchAsync.util");
const AppError = require("../utils/AppError.util");
const { sendPushNotifications } = require("../utils/push.util");
const { uploadImage, isConfigured: cloudinaryConfigured } = require("../utils/cloudinary.util");
const { isOpenNow } = require("../utils/openHours.util");
const { SERVICE_PATTERNS } = require("../utils/servicePatterns.util");
const { canReview } = require("../utils/roles.util");
const { announceMechanicChange } = require("../utils/mechanicEvents.util");

/**
 * Overwrites `isOpen` on a plain mechanic object with the live verdict
 * from its working hours (Tbilisi time). The stored flag remains the
 * fallback for mechanics without a usable schedule.
 */
const withLiveOpen = (mechanic) => {
    mechanic.isOpen = isOpenNow(mechanic.hours, mechanic.isOpen);
    return mechanic;
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

// List responses ship card-sized documents: `comments` is the unbounded
// part (every review ever written) and `location` just mirrors
// `coordinate` for the 2dsphere index — neither belongs in a list
// payload. The full document (reviews included) comes from GET /:id.
//
// `owner` (the account that manages an autoservice) is never public: it is
// a user id, and nothing a visitor does needs it. The owner's own screens
// read it through /owner/autoservices instead.
const LIST_PROJECTION = { comments: 0, location: 0, __v: 0, owner: 0 };
const DETAIL_SELECT = "-location -__v -owner";

// Results-per-request cap so payloads stay bounded as the catalogue
// grows. Callers can pass ?limit= up to MAX_LIMIT.
const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;

const parseLimit = (raw) => {
    const n = parseInt(raw, 10);
    if (!Number.isFinite(n) || n < 1) return DEFAULT_LIMIT;
    return Math.min(n, MAX_LIMIT);
};

/** True when the buffer starts like a real JPEG/PNG/WebP image. */
const looksLikeImage = (buffer) => {
    if (buffer.length < 12) return false;
    const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isPng =
        buffer[0] === 0x89 && buffer[1] === 0x50 &&
        buffer[2] === 0x4e && buffer[3] === 0x47;
    const isWebp =
        buffer.toString("ascii", 0, 4) === "RIFF" &&
        buffer.toString("ascii", 8, 12) === "WEBP";
    return isJpeg || isPng || isWebp;
};

/**
 * True when the entry is an already-stored reference we should keep as-is
 * rather than re-upload:
 *  - an absolute http(s) URL (a Cloudinary URL from a previous save or from
 *    the website, or an external stock image), or
 *  - a legacy host-independent "/uploads/..." disk path from before the
 *    Cloudinary switch (kept so old records still render via the app's
 *    re-basing; new uploads all go to Cloudinary).
 */
const isStoredReference = (entry) =>
    /^https?:\/\//i.test(entry) || entry.includes("/uploads/");

/**
 * Normalises the admin form's `images` payload into a list of stored
 * references (no count cap). Each entry is either an already-stored URL
 * (a Cloudinary URL or legacy /uploads path — kept unchanged on edit) or
 * raw base64 from the gallery picker (uploaded to Cloudinary, its absolute
 * secure_url stored). Storing absolute Cloudinary URLs means a photo added
 * on the phone is identical to one added on the website and shows on both,
 * and it survives Render wiping the local disk on redeploy. Returns
 * undefined when the caller sent no `images` field, so callers can leave
 * photos untouched.
 */
const persistMechanicPhotos = async (mechanicId, images) => {
    if (images === undefined) return undefined;
    if (!Array.isArray(images)) {
        throw new AppError("Photos must be a list.", 400);
    }

    // Validate everything up front (cheap, fail-fast), then upload the
    // fresh photos in parallel — serially, 4 photos meant 4× the
    // Cloudinary round-trip latency while the request was held open.
    const entries = [];
    for (const entry of images) {
        if (typeof entry !== "string" || !entry) continue;

        // Already stored (Cloudinary URL or legacy /uploads path) — keep it.
        if (isStoredReference(entry)) {
            entries.push({ url: entry });
            continue;
        }

        // Freshly picked photo (base64 / data URL) → validate and upload.
        const base64 = entry.replace(/^data:image\/\w+;base64,/, "");
        const buffer = Buffer.from(base64, "base64");
        if (!buffer.length) {
            throw new AppError("Photo data is invalid.", 400);
        }
        if (buffer.length > MAX_PHOTO_BYTES) {
            throw new AppError("A photo is too large (max 5 MB).", 413);
        }
        if (!looksLikeImage(buffer)) {
            throw new AppError("Only JPEG, PNG or WebP photos are allowed.", 400);
        }
        if (!cloudinaryConfigured()) {
            throw new AppError("Image storage is not configured.", 500);
        }
        entries.push({ buffer });
    }

    return Promise.all(
        entries.map((e) =>
            e.url ? e.url : uploadImage(e.buffer, { folder: "amcar/mechanics" })
        )
    );
};

/**
 * GET /mechanics — optional query params:
 * - search:    matches name, address or services (case-insensitive)
 * - service:   filter-chip key ("oil", "tires"…) or free text
 * - openNow:   "true" → only mechanics currently marked open
 * - minRating: e.g. 4.5
 * - lat,lng:   sort nearest-first via $geoNear, attach distanceMeters
 * - radius:    geo search cap in km (default 50)
 * Without lat/lng, falls back to a rating sort.
 */
const getMechanics = catchAsync(async (req, res, next) => {
    const { search, service, openNow, minRating, lat, lng, radius, sort } = req.query;
    const limit = parseLimit(req.query.limit);

    const filter = {};
    if (search && search.trim()) {
        const re = new RegExp(escapeRegex(search.trim()), "i");
        filter.$or = [{ name: re }, { address: re }, { services: re }];
    }
    if (service && service.trim()) {
        // A filter-chip key maps to its pattern (utils/servicePatterns.util.js);
        // anything else is a literal (escaped) match. Own keys only, so
        // "constructor" or "__proto__" is free text rather than a prototype
        // member handed to Mongo as a filter.
        const key = service.trim();
        filter.services = Object.prototype.hasOwnProperty.call(SERVICE_PATTERNS, key)
            ? SERVICE_PATTERNS[key]
            : new RegExp(escapeRegex(key), "i");
    }
    // NOTE: openNow is applied AFTER the query, against the live verdict
    // computed from each mechanic's working hours — the stored isOpen
    // flag is only a fallback, so filtering on it in the DB would lie.
    if (minRating && Number.isFinite(Number(minRating))) {
        filter.rating = { $gte: Number(minRating) };
    }

    const latitude = Number(lat);
    const longitude = Number(lng);
    const hasGeo =
        lat !== undefined && lng !== undefined &&
        Number.isFinite(latitude) && Math.abs(latitude) <= 90 &&
        Number.isFinite(longitude) && Math.abs(longitude) <= 180;

    let mechanics;
    if (hasGeo) {
        // Generous default: the catalogue is currently a single city, so
        // a tight cap hides every mechanic for anyone opening the app from
        // elsewhere. Distance still sorts results nearest-first; it just no
        // longer excludes. Tighten this once coverage spans many cities.
        const maxKm = Number.isFinite(Number(radius)) ? Number(radius) : 1000;
        const pipeline = [
            {
                $geoNear: {
                    near: { type: "Point", coordinates: [longitude, latitude] },
                    distanceField: "distanceMeters",
                    maxDistance: maxKm * 1000,
                    query: filter,
                    spherical: true
                }
            }
        ];
        // "Top rated": re-order by rating (highest first), nearest as the
        // tiebreak — rather than hiding lower/unrated mechanics. Default
        // ($geoNear) order is already nearest-first.
        if (sort === "rating") {
            pipeline.push({ $sort: { rating: -1, distanceMeters: 1 } });
        }
        pipeline.push({ $limit: limit }, { $project: LIST_PROJECTION });
        mechanics = await Mechanic.aggregate(pipeline);
    } else {
        // No location to sort by distance — rating-first is a sensible
        // default whether or not "Top rated" is on.
        mechanics = await Mechanic.find(filter)
            .sort("-rating -createdAt")
            .limit(limit)
            .select(LIST_PROJECTION)
            .lean();
    }

    // Live open/closed from working hours, then the openNow filter
    // against that truth.
    mechanics.forEach(withLiveOpen);
    if (openNow === "true") {
        mechanics = mechanics.filter((m) => m.isOpen);
    }

    return res.json({
        success: true,
        mechanics
    });
});

/**
 * GET /mechanics/:id — the full document, reviews included. List
 * responses are card-sized (no comments); the details screen fetches
 * the rest from here.
 */
const getMechanic = catchAsync(async (req, res, next) => {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
        return next(new AppError("Mechanic id is invalid.", 400));
    }

    const mechanic = await Mechanic.findById(id).select(DETAIL_SELECT).lean();
    if (!mechanic) {
        return next(new AppError("Mechanic not found.", 404));
    }

    return res.json({ success: true, mechanic: withLiveOpen(mechanic) });
});

/**
 * POST /mechanics — creates a mechanic, then notifies every client:
 * - realtime: `mechanic:new` over socket.io (in-app banner)
 * - push: Expo notification to every user with a stored push token
 */
const createMechanic = catchAsync(async (req, res, next) => {
    const data = { ...req.body };
    // `image`/`images` are derived from the gallery payload below.
    delete data.image;
    delete data.images;

    // Build the doc first so we have an _id to name the photo files with.
    const mechanic = new Mechanic(data);
    const urls = await persistMechanicPhotos(mechanic._id, req.body.images);
    if (urls) {
        mechanic.images = urls;
        mechanic.image = urls[0] || null;
    }
    await mechanic.save();

    const io = req.app.get("io");
    // Broadcast the card-sized shape, not the whole document — this goes
    // to every connected socket.
    io?.emit("mechanic:new", {
        _id: mechanic._id,
        name: mechanic.name,
        image: mechanic.image,
        icon: mechanic.icon,
        rating: mechanic.rating,
        reviews: mechanic.reviews,
        isOpen: isOpenNow(mechanic.hours, mechanic.isOpen),
        address: mechanic.address,
        services: mechanic.services,
        coordinate: mechanic.coordinate
    });

    // Fire-and-forget: the API response must not wait on push delivery.
    // ($type — unlike $ne: null — can use the partial index on the field.)
    User.find({ expoPushToken: { $type: "string" } })
        .select("expoPushToken")
        .then((users) =>
            sendPushNotifications(
                users.map((u) => u.expoPushToken),
                {
                    title: "New mechanic nearby 🔧",
                    body: `${mechanic.name} just joined Amcar${mechanic.address ? ` — ${mechanic.address}` : ""}`,
                    data: { type: "mechanic:new", mechanicId: String(mechanic._id) }
                }
            )
        )
        .catch((err) => console.error("Push lookup failed:", err.message));

    return res.status(201).json({
        success: true,
        mechanic
    });
});

/**
 * POST /mechanics/:id/reviews  { rating: 1–5, text? }
 * Adds a review under the signed-in user's name and folds it into the
 * mechanic's aggregate rating/review count.
 */
const addReview = catchAsync(async (req, res, next) => {
    const { id } = req.params;
    const rating = Number(req.body.rating);
    const text = (req.body.text || "").trim();

    // Autoservice owners cannot review at all — not someone else's shop
    // either — so a shop cannot pad its own rating or sink a competitor's.
    // The app hides the form for them; this is the check that counts.
    // (The website enforces the same rule with requireDriver.)
    if (!canReview(req.user.role)) {
        return next(new AppError("Autoservice owner accounts cannot write reviews.", 403));
    }
    if (!mongoose.isValidObjectId(id)) {
        return next(new AppError("Mechanic id is invalid.", 400));
    }
    if (!rating || rating < 1 || rating > 5) {
        return next(new AppError("Rating must be between 1 and 5.", 400));
    }

    // Atomic pipeline update: prepend the comment and fold the rating in
    // without loading + rewriting the ever-growing document (the old
    // load/unshift/save round-tripped the whole comments array and could
    // drop concurrent reviews). `$literal` keeps user text from being
    // read as an expression. Field refs read pre-update values, so the
    // running average uses the old rating/reviews pair.
    const comment = {
        _id: new mongoose.Types.ObjectId(),
        user: req.user._id,
        author: req.user.fullname || "Amcar user",
        rating,
        text,
        date: new Date()
    };

    // `owner: { $ne }` — nobody reviews an autoservice they manage (an
    // admin can own one too).
    const mechanic = await Mechanic.findOneAndUpdate(
        { _id: id, owner: { $ne: req.user._id } },
        [{
            $set: {
                comments: {
                    $concatArrays: [[{ $literal: comment }], { $ifNull: ["$comments", []] }]
                },
                reviews: { $add: [{ $ifNull: ["$reviews", 0] }, 1] },
                rating: {
                    $round: [
                        {
                            $divide: [
                                {
                                    $add: [
                                        {
                                            $multiply: [
                                                { $ifNull: ["$rating", 0] },
                                                { $ifNull: ["$reviews", 0] }
                                            ]
                                        },
                                        rating
                                    ]
                                },
                                { $add: [{ $ifNull: ["$reviews", 0] }, 1] }
                            ]
                        },
                        1
                    ]
                }
            }
        }],
        // Mongoose 9 requires opting in to aggregation-pipeline updates.
        { new: true, updatePipeline: true }
    ).select(DETAIL_SELECT);

    if (!mechanic) {
        if (await Mechanic.exists({ _id: id })) {
            return next(new AppError("You cannot review your own autoservice.", 403));
        }
        return next(new AppError("Mechanic not found.", 404));
    }

    return res.status(201).json({
        success: true,
        mechanic
    });
});

/**
 * Recomputes a mechanic's aggregate rating/review count from its
 * current comments array. Every review always carries a comment, so the
 * array is the source of truth after an edit or delete.
 */
const recomputeRating = (mechanic) => {
    const list = mechanic.comments || [];
    mechanic.reviews = list.length;
    mechanic.rating = list.length
        ? Math.round(
              (list.reduce((sum, c) => sum + (c.rating || 0), 0) / list.length) * 10
          ) / 10
        : 0;
};

/**
 * A saved mechanic doc shaped for the client: live open/closed applied,
 * internal-only fields stripped. Loading the FULL doc (no field
 * deselection) keeps `.save()` clean — the geo pre-save hook and version
 * key both stay intact — while these are removed only from the response.
 */
const toClientMechanic = (mechanicDoc) => {
    const obj = withLiveOpen(mechanicDoc.toObject());
    delete obj.location;
    delete obj.__v;
    delete obj.owner;
    return obj;
};

/**
 * PATCH /mechanics/:id/reviews/:reviewId  { rating?, text? }
 * Edits the signed-in user's own review. A user can never edit another
 * user's review (ownership is enforced against the stored `user` id).
 */
const updateReview = catchAsync(async (req, res, next) => {
    const { id, reviewId } = req.params;

    if (!mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(reviewId)) {
        return next(new AppError("Review id is invalid.", 400));
    }

    const hasRating = req.body.rating !== undefined;
    const rating = Number(req.body.rating);
    if (hasRating && (!rating || rating < 1 || rating > 5)) {
        return next(new AppError("Rating must be between 1 and 5.", 400));
    }
    const hasText = req.body.text !== undefined;
    const text = (req.body.text || "").trim().slice(0, 500);

    const mechanic = await Mechanic.findById(id);
    if (!mechanic) {
        return next(new AppError("Mechanic not found.", 404));
    }

    const comment = mechanic.comments.id(reviewId);
    if (!comment) {
        return next(new AppError("Review not found.", 404));
    }
    // Ownership: only the author may edit. Compares the stored user id
    // against the authenticated user — no other user can slip through.
    if (String(comment.user) !== String(req.user._id)) {
        return next(new AppError("You can only edit your own review.", 403));
    }

    if (hasRating) comment.rating = rating;
    if (hasText) comment.text = text;
    if (hasRating) recomputeRating(mechanic);

    await mechanic.save();

    return res.json({ success: true, mechanic: toClientMechanic(mechanic) });
});

/**
 * DELETE /mechanics/:id/reviews/:reviewId
 * Removes the signed-in user's own review (admins may also remove any
 * review for moderation). The aggregate rating/count is recomputed.
 */
const deleteReview = catchAsync(async (req, res, next) => {
    const { id, reviewId } = req.params;

    if (!mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(reviewId)) {
        return next(new AppError("Review id is invalid.", 400));
    }

    const mechanic = await Mechanic.findById(id);
    if (!mechanic) {
        return next(new AppError("Mechanic not found.", 404));
    }

    const comment = mechanic.comments.id(reviewId);
    if (!comment) {
        return next(new AppError("Review not found.", 404));
    }
    const isOwner = String(comment.user) === String(req.user._id);
    const isAdmin = req.user.role === "admin";
    if (!isOwner && !isAdmin) {
        return next(new AppError("You can only delete your own review.", 403));
    }

    mechanic.comments.pull(reviewId);
    recomputeRating(mechanic);
    await mechanic.save();

    return res.json({ success: true, mechanic: toClientMechanic(mechanic) });
});

const EDITABLE_FIELDS = [
    "name",
    "image",
    "icon",
    "rating",
    "reviews",
    "isOpen",
    "address",
    "phone",
    "services",
    "priceList",
    "hours",
    "coordinate"
];

/** PATCH /mechanics/:id — admin-only whitelisted update. */
const updateMechanic = catchAsync(async (req, res, next) => {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
        return next(new AppError("Mechanic id is invalid.", 400));
    }

    const updates = {};
    for (const field of EDITABLE_FIELDS) {
        if (req.body[field] !== undefined) updates[field] = req.body[field];
    }

    // Gallery photos: persist new picks, keep existing URLs, and mirror
    // the first one onto `image` for the card/hero. Overrides any raw
    // `image`/`images` that slipped through the whitelist loop.
    if (req.body.images !== undefined) {
        const urls = await persistMechanicPhotos(id, req.body.images);
        updates.images = urls;
        updates.image = urls[0] || null;
    }

    if (Object.keys(updates).length === 0) {
        return next(new AppError("Nothing to update.", 400));
    }

    const mechanic = await Mechanic.findByIdAndUpdate(id, updates, {
        new: true,
        runValidators: true
    });

    if (!mechanic) {
        return next(new AppError("Mechanic not found.", 404));
    }

    announceMechanicChange(req, mechanic._id, "updated");
    return res.json({
        success: true,
        mechanic
    });
});

/** DELETE /mechanics/:id — admin-only. */
const deleteMechanic = catchAsync(async (req, res, next) => {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
        return next(new AppError("Mechanic id is invalid.", 400));
    }

    const mechanic = await Mechanic.findByIdAndDelete(id);

    if (!mechanic) {
        return next(new AppError("Mechanic not found.", 404));
    }

    await ProfileView.deleteMany({ mechanic: mechanic._id });
    announceMechanicChange(req, mechanic._id, "deleted");
    return res.json({ success: true });
});

module.exports = {
    getMechanics,
    getMechanic,
    createMechanic,
    updateMechanic,
    deleteMechanic,
    addReview,
    updateReview,
    deleteReview,
    // Shared with owner.controller.js — owners' photos go through the same
    // validation and the same Cloudinary folder as the admin panel's.
    persistMechanicPhotos,
    withLiveOpen
};
