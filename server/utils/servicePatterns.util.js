// Filter-chip keys → patterns over the free-form `services` strings.
// Mechanics enter services in Georgian (ka), so each pattern matches
// both the English term and its Georgian stem(s); without the Georgian
// side the chips matched nothing against real data.
//
// Mirror of SERVICE_PATTERNS in client/src/utils/mechanicFilter.js — the
// app's catalogue filters with that copy, the map filters through
// GET /mechanics?service= with this one, so a chip added to one must be
// added to the other. Both test suites pin the same Georgian fixtures.
//
// Literal Georgian characters, never \u escapes: these regexes are handed
// to MongoDB, whose PCRE engine does not understand JavaScript's \uXXXX.
const SERVICE_PATTERNS = Object.freeze({
    oil: /oil|lube|fluid|ზეთ/i,
    tires: /tire|tyre|wheel|balanc|flat|vulcan|align|საბურავ|ბორბ|ბალანს|ვულკან|რაზვალ/i,
    carWash: /wash|რეცხ/i,
    selfWash: /self[\s-]*(?:service\s*)?(?:car\s*)?wash|თვით\s*რეცხ|თვითმომსახურ/i,
    diagnostics: /diagnost|inspect|დიაგნ/i,
    brakes: /brake|მუხრუჭ|ხუნდ/i,
    suspension: /suspension|chassis|shock\s*absorb|strut|სავალ(?!დებ)|ამორტიზ|საკიდ/i,
    engine: /engine(?!\s*(?:oil|wash))|ძრავ(?!ის\s*(?:ზეთ|რეცხ))|მოტორ(?!ის\s*ზეთ)/i,
    transmission: /transmission|gear\s*box|clutch|გადაცემათა|კოლოფ|ტრანსმის|გადაბმ|ქლაჩ|კლაჩ|ვარიატორ|აკპპ/i,
    electrics: /electric|ელექტრ/i,
    battery: /batter|accumulator|აკუმულატ|აკუმლატ/i,
    ac: /air[\s-]*con|a\/c|climate|freon|კონდიც|ფრეონ|კლიმატ/i,
    body: /body|paint|dent|ძარ|ღებავ|საღებ|ღებვ|თუნუქ/i,
    detailing: /detail|polish|ceramic|ქიმწმენდ|ქიმიური\s*წმენდ|პოლირ|დითეილ|დეტეილ|კერამიკ/i,
    glass: /glass|windshield|windscreen|tint|საქარე|ავტომინ|ტონირ|(?:^|[^ა-ჰ])მინ(?:ა|ის|ებ|ით)/i,
    exhaust: /exhaust|muffler|silencer|catalyt|მაყუჩ|კატალიზ|გამონაბოლქვ|აუსპუხ/i,
    gas: /\blpg\b|\bcng\b|methane|propane|gas\s*(?:system|equipment|install)|მეთან|პროპან|გაზის\s*(?:მოწყობ|სისტემ|დამონტ|დაყენ|ბალონ)|ავტოგაზ|გაზზე/i,
    towing: /tow(?:ing|\s*truck|\s*service)|evacuat|ევაკუა|ბუქსირ/i,
    inspection: /technical\s*inspection|roadworth|ტექ(?:ნიკური)?\.?\s*დათვალიერ|ტექინსპექ/i
});

module.exports = { SERVICE_PATTERNS };
