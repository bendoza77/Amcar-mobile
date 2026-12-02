/**
 * Retires the single-identity unique indexes that predate role-scoped
 * accounts.
 *
 * One email / phone / Google account may hold a driver account AND an
 * autoservice-owner account, so uniqueness is (identity + role). Mongoose
 * builds those new indexes on boot but never drops the old ones, and while
 * any of the old ones exists MongoDB refuses the second account of an
 * identity with E11000, whichever role it is for. That is exactly the
 * "I can't open an owner account with the email my driver account uses"
 * failure, in both directions and for phone numbers too.
 *
 * Each old index is dropped only once its replacement exists, so the
 * identity is never left without a uniqueness guarantee. Each new key is a
 * superset of the old one, so the drop cannot let a real duplicate in.
 * Idempotent: on an already-migrated database it does nothing.
 *
 * Runs on server boot (app.js) and from scripts/roleScopedIdentityIndexes.js.
 * The website's User model sets autoIndex: false, so it never rebuilds them.
 */

/** Old index name → the role-scoped index that replaces it. */
const LEGACY_IDENTITY_INDEXES = Object.freeze({
    email_1: "email_1_role_1",
    phoneE164_1: "phoneE164_1_role_1",
    provider_1_providerId_1: "provider_1_providerId_1_role_1"
});

/**
 * Which legacy indexes may be dropped now: present, and replaced.
 * Pure: tests/roleIndexes.test.js runs it under plain Node.
 *
 * @param {string[]} existingNames index names currently on users
 * @returns {string[]}
 */
const legacyIndexesToDrop = (existingNames) => {
    const existing = new Set(existingNames);
    return Object.entries(LEGACY_IDENTITY_INDEXES)
        .filter(([legacy, replacement]) => existing.has(legacy) && existing.has(replacement))
        .map(([legacy]) => legacy);
};

/**
 * Drops whatever legacy identity indexes are safe to drop on `collection`.
 * Never throws: a failure is logged and the server carries on, as it did
 * before this ran.
 *
 * @param {import("mongodb").Collection} collection the users collection
 * @returns {Promise<string[]>} the names dropped
 */
const dropLegacyIdentityIndexes = async (collection) => {
    const dropped = [];
    try {
        const names = (await collection.indexes()).map((i) => i.name);
        for (const name of legacyIndexesToDrop(names)) {
            try {
                await collection.dropIndex(name);
                dropped.push(name);
            } catch (err) {
                // Another instance dropped it first.
                if (err.codeName !== "IndexNotFound") throw err;
            }
        }
        if (dropped.length) {
            console.log(`[indexes] dropped legacy identity indexes: ${dropped.join(", ")}`);
        }
    } catch (err) {
        console.error("[indexes] could not retire legacy identity indexes:", err.message);
    }
    return dropped;
};

module.exports = {
    LEGACY_IDENTITY_INDEXES,
    legacyIndexesToDrop,
    dropLegacyIdentityIndexes
};
