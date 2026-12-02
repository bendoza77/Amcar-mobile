const test = require("node:test");
const assert = require("node:assert/strict");

const { buildOwnerPayload, localPhoneDigits } = require("../utils/ownerAutoservice.util");

// The owner form's rules. They mirror the website's buildPayload, because
// an autoservice saved in the app must be editable on the website and the
// other way round.
//
// Run with: npm test   (in server/)

const valid = () => ({
    name: "  ავტოსერვისი გიო ",
    address: "ვაჟა-ფშაველას 12, თბილისი",
    phone: "+995 599 12-34-56",
    icon: "Droplets",
    images: ["https://res.cloudinary.com/demo/image/upload/a.jpg", "iVBORw0KGgoAAA"],
    coordinate: { latitude: 41.7151, longitude: 44.8271 },
    priceList: [
        { service: "ზეთის შეცვლა", price: "35 ₾" },
        { service: "   ", price: "10" }
    ],
    hours: [
        { day: "ორშაბათი – პარასკევი", time: "09:00 – 18:00" },
        { day: "კვირა", time: "" }
    ]
});

test("a complete form becomes the shared document shape", () => {
    const { payload, error } = buildOwnerPayload(valid());
    assert.equal(error, undefined);
    assert.equal(payload.name, "ავტოსერვისი გიო");
    assert.equal(payload.phone, "599 123 456");
    assert.equal(payload.icon, "Droplets");
    assert.deepEqual(payload.coordinate, { latitude: 41.7151, longitude: 44.8271 });
    // Blank service rows are dropped; `services` mirrors the names.
    assert.deepEqual(payload.services, ["ზეთის შეცვლა"]);
    assert.equal(payload.priceList[0].serviceId, "");
    // A day with no time is closed, in the word every parser reads.
    assert.equal(payload.hours[1].time, "Closed");
    assert.equal(payload.images.length, 2);
    // Never sent → never written (keeps the website team's blurb).
    assert.equal("description" in payload, false);
});

test("every field the profile shows is required", () => {
    const cases = [
        [{ name: " " }, "NAME_REQUIRED"],
        [{ address: "" }, "ADDRESS_REQUIRED"],
        [{ phone: "12345" }, "INVALID_PHONE"],
        [{ coordinate: null }, "COORDINATE_REQUIRED"],
        [{ coordinate: { latitude: 0, longitude: 0 } }, "COORDINATE_REQUIRED"],
        [{ coordinate: { latitude: 91, longitude: 44 } }, "COORDINATE_REQUIRED"],
        [{ coordinate: { latitude: "x", longitude: 44 } }, "COORDINATE_REQUIRED"],
        [{ images: [] }, "PHOTO_REQUIRED"],
        [{ images: ["a", "b", "c", "d", "e"] }, "TOO_MANY_PHOTOS"],
        [{ priceList: [{ service: "" }] }, "SERVICE_REQUIRED"],
        [{ hours: [] }, "HOURS_REQUIRED"]
    ];
    for (const [patch, code] of cases) {
        assert.equal(buildOwnerPayload({ ...valid(), ...patch }).error, code, code);
    }
});

test("rating, reviews and ownership can never be written by the form", () => {
    const { payload } = buildOwnerPayload({
        ...valid(),
        rating: 5,
        reviews: 999,
        comments: [{ rating: 5 }],
        owner: "507f1f77bcf86cd799439011"
    });
    for (const key of ["rating", "reviews", "comments", "owner", "isOpen"]) {
        assert.equal(key in payload, false, key);
    }
});

test("an unusable icon falls back to the default instead of being stored", () => {
    assert.equal("icon" in buildOwnerPayload({ ...valid(), icon: "<script>" }).payload, false);
    assert.equal("icon" in buildOwnerPayload({ ...valid(), icon: { $gt: "" } }).payload, false);
});

test("Georgian phone numbers in every way people type them", () => {
    assert.equal(localPhoneDigits("599123456"), "599123456");
    assert.equal(localPhoneDigits("+995599123456"), "599123456");
    assert.equal(localPhoneDigits("995 599 12 34 56"), "599123456");
    assert.equal(localPhoneDigits("59912345"), "");
    assert.equal(localPhoneDigits(undefined), "");
});
