const mongoose = require("mongoose");

const mechanicSchema = new mongoose.Schema({
    name: {
        type: String,
        required: [true, "Mechanic name is required"],
        trim: true
    },

    image: {
        type: String,
        default: null
    },

    // Up to 4 gallery photos. `image` mirrors images[0] so existing
    // card/hero rendering keeps working without changes.
    images: {
        type: [String],
        default: []
    },

    // Profile icon, stored as an icon NAME (e.g. "Wrench") — the website's
    // admin panel picks one from its Lucide set. The mobile app maps the
    // name onto an Ionicons glyph (client/src/utils/mechanicIcon.js) and
    // draws it on the map pin, the mechanic profile and list rows. Must be
    // declared here or Mongoose strips it from hydrated responses (the
    // review endpoints return a document, not a lean object).
    icon: {
        type: String,
        trim: true,
        default: null
    },

    rating: {
        type: Number,
        min: 0,
        max: 5,
        default: 0
    },

    reviews: {
        type: Number,
        default: 0
    },

    isOpen: {
        type: Boolean,
        default: true
    },

    address: {
        type: String,
        trim: true,
        default: null
    },

    phone: {
        type: String,
        trim: true,
        default: null
    },

    services: [{ type: String, trim: true }],

    // The website writes two more fields per row — the shared service
    // catalogue id and a per-service icon name. Declared so a document
    // saved through this model keeps them instead of Mongoose stripping
    // what the other client wrote.
    priceList: [
        {
            service: { type: String, trim: true },
            price: { type: String, trim: true },
            serviceId: { type: String, trim: true, default: "" },
            icon: { type: String, trim: true, default: "" }
        }
    ],

    // Short blurb the website's admin panel writes. Not shown by the app
    // yet; declared so an owner's save never drops it.
    description: {
        type: String,
        trim: true,
        default: null
    },

    // The account (role "mechanic") that registered and manages this
    // autoservice, from the app or the website; null for the ones the
    // Amcar team added. Never sent in a public response — see
    // PUBLIC_HIDDEN_FIELDS in mechanic.controller.js.
    owner: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    },

    comments: [
        {
            user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
            author: { type: String, trim: true },
            rating: { type: Number, min: 1, max: 5, required: true },
            text: { type: String, trim: true, default: "" },
            date: { type: Date, default: Date.now }
        }
    ],

    hours: [
        {
            day: String,
            time: String
        }
    ],

    coordinate: {
        latitude: { type: Number, required: true },
        longitude: { type: Number, required: true }
    },

    // GeoJSON mirror of `coordinate`, kept in sync by the hooks below.
    // Powers $geoNear / $near queries — note the [lng, lat] order.
    location: {
        type: { type: String, enum: ["Point"], default: "Point" },
        coordinates: { type: [Number], default: undefined }
    }
}, { timestamps: true, collection: "mechanics" });

mechanicSchema.index({ location: "2dsphere" });
// "My autoservices" lookups. Partial: most mechanics have no owner. The
// website declares this exact index too, so whichever server builds it
// first, the other's build is a no-op.
mechanicSchema.index(
    { owner: 1 },
    { partialFilterExpression: { owner: { $type: "objectId" } } }
);

const toGeoPoint = (coordinate) => ({
    type: "Point",
    coordinates: [coordinate.longitude, coordinate.latitude]
});

mechanicSchema.pre("save", function () {
    if (this.coordinate?.latitude != null) {
        this.location = toGeoPoint(this.coordinate);
    }
});

// Covers findByIdAndUpdate in the admin PATCH controller.
mechanicSchema.pre("findOneAndUpdate", function () {
    const update = this.getUpdate() || {};
    const coordinate = update.coordinate ?? update.$set?.coordinate;
    if (coordinate?.latitude != null) {
        this.set({ location: toGeoPoint(coordinate) });
    }
});

/**
 * One-time backfill for mechanics created before `location` existed —
 * $geoNear silently skips documents without the indexed field.
 */
mechanicSchema.statics.backfillLocations = function () {
    return this.updateMany(
        { "location.coordinates": { $exists: false }, "coordinate.latitude": { $exists: true } },
        [{
            $set: {
                location: {
                    type: "Point",
                    coordinates: ["$coordinate.longitude", "$coordinate.latitude"]
                }
            }
        }],
        // Mongoose 9 requires opting in to aggregation-pipeline updates.
        { updatePipeline: true }
    );
};

const Mechanic = mongoose.model("Mechanic", mechanicSchema);

module.exports = Mechanic;
