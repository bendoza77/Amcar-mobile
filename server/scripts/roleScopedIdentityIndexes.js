/**
 * One-time migration: make every sign-in identity unique PER ROLE.
 *
 *   before: email                unique
 *           phoneE164            unique
 *           provider+providerId  unique
 *   after:  email+role, phoneE164+role, provider+providerId+role  unique
 *
 * so one email / phone / Google account can hold a driver ("client")
 * account AND a separate autoservice-owner ("mechanic") account.
 *
 * The provider index matters as much as the other two: a phone sign-in
 * stores the number as its providerId, so with the old index the owner
 * account for a number that already has a driver account could never be
 * created.
 *
 * Every new index is built before any old one is dropped, so uniqueness is
 * enforced the whole time; each new key is a superset of the old one, so
 * data that satisfied the old index always satisfies the new. Safe to run
 * again: whatever is already done is skipped. Supersedes the website repo's
 * script of the same name (which did not cover the provider index).
 *
 *   npm run migrate:role-indexes             # dry run: prints the plan
 *   npm run migrate:role-indexes -- --apply  # changes the database
 */
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
const mongoose = require("mongoose");

const APPLY = process.argv.includes("--apply");

const NEW_INDEXES = [
    {
        key: { email: 1, role: 1 },
        options: {
            name: "email_1_role_1",
            unique: true,
            partialFilterExpression: { email: { $type: "string" } }
        }
    },
    {
        key: { phoneE164: 1, role: 1 },
        options: {
            name: "phoneE164_1_role_1",
            unique: true,
            partialFilterExpression: { phoneE164: { $type: "string" } }
        }
    },
    {
        key: { provider: 1, providerId: 1, role: 1 },
        options: {
            name: "provider_1_providerId_1_role_1",
            unique: true,
            partialFilterExpression: { providerId: { $type: "string" } }
        }
    }
];
const OLD_INDEXES = ["email_1", "phoneE164_1", "provider_1_providerId_1"];

async function main() {
    if (!process.env.MONGO_URI) throw new Error("MONGO_URI is not set");
    await mongoose.connect(process.env.MONGO_URI);
    const users = mongoose.connection.db.collection("users");
    const existing = (await users.indexes()).map((i) => i.name);
    console.log(`${APPLY ? "APPLY" : "DRY RUN"} on ${mongoose.connection.name}.users`);
    console.log("current indexes:", existing.join(", "));

    for (const { key, options } of NEW_INDEXES) {
        if (existing.includes(options.name)) {
            console.log(`= ${options.name} already exists`);
            continue;
        }
        console.log(`+ create ${options.name}`);
        if (APPLY) await users.createIndex(key, options);
    }
    for (const name of OLD_INDEXES) {
        if (!existing.includes(name)) {
            console.log(`= ${name} already gone`);
            continue;
        }
        console.log(`- drop ${name}`);
        if (APPLY) await users.dropIndex(name);
    }

    if (APPLY) console.log("after:", (await users.indexes()).map((i) => i.name).join(", "));
    else console.log("nothing changed — rerun with --apply");
}

main()
    .catch((err) => {
        console.error("migration failed:", err.message);
        process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
