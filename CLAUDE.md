# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

**Amcar** — a mobile app for finding nearby car mechanics in Georgia (the country). Two parts in one repo:

- `client/` — Expo / React Native app (SDK 54, RN 0.81, React 19, **New Architecture on**). The map *is* the product.
- `server/` — Express 5 + MongoDB (Mongoose) + Socket.io REST/realtime API.
- `tools/` — bundled `cloudflared.exe` for exposing the local server over a public tunnel (dev sharing).

The product was renamed from "CarMaster"/"sando" to "Amcar". Several **technical identifiers intentionally stay `carmaster`**: the app `scheme`, AsyncStorage/SecureStore keys (`carmaster.token`, `carmaster.user`), the Firebase project (`carmaster-7a9c0`), and the Mongo database name (`CarMaster`). Don't "fix" these to `amcar` — it breaks existing sessions/data.

## Commands

Run client commands from `client/`, server commands from `server/`.

```bash
# Client (Expo)
npx expo start            # Metro dev server; scan QR with Expo Go
npx expo start -c         # REQUIRED after changing .env, app.json, or first use of a native/worklet feature (clears cache)
npx expo run:android      # build to emulator/device
npx expo run:ios

# Server (no start script defined)
nodemon app.js            # dev with auto-reload (this is how it's normally run)
node app.js               # plain run
```

There is **no test suite** (the server `test` script is a stub) and **no linter configured**. Verify changes by running the app and exercising the flow, or by hitting the API with `curl` (server listens on port 3000).

## Environment & connectivity

- **Server** needs `server/.env`: `MONGO_URI`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `GOOGLE_CLIENT_ID`, `GOOGLE_MAPS_API_KEY`, `RESEND_API_KEY` (OTP email is sent via Resend's HTTPS API in `email.util.js` — SMTP/Gmail is **not** used because Render blocks outbound SMTP ports; optionally set `RESEND_FROM` once you verify a sending domain, otherwise it defaults to `onboarding@resend.dev`, which only delivers to your own Resend account email), `ADMIN_EMAILS` (comma-separated; these emails are auto-promoted to `admin` on every request via `protect.middleware.js`), `FIREBASE_SERVICE_ACCOUNT` (the Firebase service-account JSON as a single-line string — used by `firebaseAdmin.util.js` to verify the ID token from phone-number sign-in; or set `GOOGLE_APPLICATION_CREDENTIALS` to a file path instead), and Cloudinary creds — either `CLOUDINARY_URL` (`cloudinary://<key>:<secret>@<cloud>`) **or** the trio `CLOUDINARY_CLOUD_NAME` / `CLOUDINARY_API_KEY` / `CLOUDINARY_API_SECRET` (used by `cloudinary.util.js` for all image uploads; **the web admin panel must use the same Cloudinary account** so both clients produce identical URLs).
- **Client API base URL** is resolved in `client/src/config/index.js` → `resolveApiUrl()`, in priority order:
  1. `EXPO_PUBLIC_API_URL` from `client/.env` (e.g. a Cloudflare tunnel) — **overrides everything, including production**. `EXPO_PUBLIC_*` vars are inlined at bundle time, so editing `.env` requires `expo start -c`.
  2. `PRODUCTION_API_URL` constant when `!__DEV__`.
  3. Dev fallback: auto-derives the LAN IP from Metro's `hostUri` (Android emulator remaps `localhost`→`10.0.2.2`).
- All client requests go through `client/src/api/client.js` → `${API_URL}/api/v1<path>`, JWT sent as `Authorization: Bearer`. The server binds `0.0.0.0` and CORS reflects the origin, so a physical phone reaches the laptop by LAN IP.

## Architecture

**Auth** is passwordless: email + 4-digit OTP (`auth.controller.js`, emailed via Resend's HTTPS API in `email.util.js`) or Google OAuth. Issues a 30-day JWT. Client stores the JWT in **SecureStore** (encrypted) and caches the user profile in **AsyncStorage**; both live in `AuthContext` (`client/src/context/AuthContext.js`), which also exposes `signIn/signOut/updateUser` and favorites helpers (`isFavorite`, `toggleFavorite`). `AppServices` (mounted while signed in) wires push-token sync and the realtime socket.

**Mechanics & geo search** (`mechanic.controller.js` + `mechanic.model.js`): each mechanic has a `coordinate {lat,lng}` and a GeoJSON `location` mirror kept in sync by model hooks (and `backfillLocations()` on boot) to power a `2dsphere` index. `GET /mechanics` runs `$geoNear` when `lat/lng` are present (nearest-first, attaches `distanceMeters`), else a rating sort. Query params: `service`, `openNow`, `minRating`, `sort=rating`, `radius` (km, **default 1000** — generous because the catalogue is currently a single city; tighten when coverage expands), `lat/lng`, `search`. The home map fetches the whole catalogue nearest-first (no `radius`; the bottom sheet trims to 5 km client-side) with **lat/lng rounded to 3 decimals** so cache keys stay stable across GPS jitter; the full catalogue screen (`AllMechanicsScreen`) sends `sort=rating` with no location. There is **no free-text mechanic search in the UI** — mechanics are found via the filter chips; the search bar on the map is a *location* search only. `client/src/api/mechanicsCache.js` is a stale-while-revalidate cache **persisted to AsyncStorage** (top entries), so lists paint instantly on cold start; screens can await `mechanicsCacheReady` for the disk copy.

**Mechanic service data is stored in Georgian.** Filter-chip keys (`oil`, `brakes`, …) map to regexes in `SERVICE_PATTERNS` that must match **both English and Georgian** keywords — English-only patterns silently return zero results.

**Images go through Cloudinary.** Avatars and mechanic photos are uploaded to Cloudinary by `server/utils/cloudinary.util.js` (`uploadImage`), and the mechanic/user docs store the **absolute `https://res.cloudinary.com/...` secure_url**. This is deliberate: the mobile app and the website share one database, so both must store the *same kind* of URL for a photo added on one to show on the other — and Cloudinary URLs also survive Render wiping the ephemeral local disk on redeploy. Flow: the client sends base64 (data URL) → the controller validates size/type (≤5 MB, JPEG/PNG/WebP magic-byte sniff) → `uploadImage` returns the secure_url → stored. On edit, entries that are already an `http(s)` URL (a prior Cloudinary URL, or one the website made) are kept as-is (see `isStoredReference` in `mechanic.controller.js`); avatars overwrite in place via a stable `public_id` (the user id). The client still wraps every image URI in `client/src/utils/media.js` → `resolveMediaUri()`, which passes absolute URLs through untouched and re-bases only **legacy** `/uploads/...` paths from before the Cloudinary switch onto the current `API_URL`. `server/uploads/` static serving remains only for those legacy records.

**Realtime** (`server/app.js`): Socket.io shares the HTTP server. The handshake verifies the same JWT; authenticated sockets join `user:<id>`, and `mechanic`/`admin` accounts join the `responders` room. Events: `mechanic:new` (broadcast), `sos:new` (→ responders), `sos:accepted` (→ requester). Controllers reach io via `req.app.get("io")`. Push notifications mirror these (`utils/push.util.js`, Expo).

**Directions**: `GET /directions` proxies the Google Directions API server-side so the Maps key never ships in the app. The map draws the returned road polyline; distance/duration shown during navigation are real Google values, while the per-card ETA in lists is a rough `km × 2` estimate. `startRoute` requests the route **immediately from the live watcher position** (never await a fresh GPS fix first — that blocked the route for seconds), then refines the origin in the background if a precise fix lands >50 m away.

**Place search** (`geocode.controller.js` + `geocode.util.js`): the map's top search bar. `GET /geocode?q=&lang=` proxies **Places Autocomplete** (Google-Maps-style suggestions, `{ name, placeId }`); `GET /geocode/place?id=` resolves a tapped suggestion to coordinates (Place Details). If the key's project lacks the Places API the server transparently falls back to the **Geocoding API** (entries then carry `coordinate` directly — the client handles both shapes). `GET /geocode?full=true` forces a raw-text geocode, used when the user submits a full address that produced no suggestions. All lookups are TTL-cached server-side (billable).

## Client conventions

- **Reanimated 4 + Gesture Handler** (UI-thread animation) are used for smooth gestures (e.g. `components/BottomSheet`). There is **no `babel.config.js`** — Expo's default transform applies `babel-preset-expo`, which auto-enables the worklets plugin because `react-native-worklets` is installed. **Do not add a `babel.config.js` that references `babel-preset-expo`**: the `node_modules` layout is non-standard (nested, not hoisted) and the preset is unresolvable from the project root, which would break the build.
- Navigation is a single headerless native-stack (`navigation/StackNavigator.js`); there are no tab bars. Movement happens via the bottom-rising `MenuSheet`, the draggable bottom sheet, and map markers.
- Theming via `theme/ThemeContext` (light/dark + design tokens in `constants/`); always pull colors/spacing/typography from there. Styles are built with a memoized `createStyles(colors, ...)` pattern.
- i18n via `react-i18next` with `en` and `ka` (Georgian) — add every user-facing string to **both** `i18n/en.js` and `i18n/ka.js`.
- `HomeMapScreen` re-renders frequently (GPS ticks). It is heavily memoized; keep map markers/`MechanicMarker` cheap and avoid putting live location into fetch-effect dependencies (use a ref + a one-shot `hasFix` trigger, as already done).
