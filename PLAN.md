# openForkLift: project plan

_Written 2026-12-13. A living document: update it as decisions are made._

## Goal

One Android app for lifting **and** food, backed by a few small services on the NAS, that:

1. works offline and syncs whenever the phone can reach the NAS (home Wi-Fi, or the split-tunnel VPN);
2. pulls in health data through **Health Connect** (Google Health/Fit, openScale via openScale Sync, …);
3. exposes everything to **Claude over MCP**, first on the LAN, later through a Cloudflare Tunnel, so
   Claude chat can help with training and nutrition goals and make charts of all of it.

Upstream (openGym, openNutrition) is a **source of ideas**, not something to stay merged with. We watch
it and reimplement what we like.

---

## What we start from

Both upstreams already have more of this than expected:

| | openGym (`apps/gym`) | openNutrition (`apps/nutrition`) |
|---|---|---|
| UI | React 19 + Vite **SPA**, offline-first (localStorage mirrored to a file on the phone) | Next.js (server-rendered), PWA |
| Android | Capacitor app, **bundles the UI**, works alone or synced to a server | Capacitor *shell* that opens the server's pages (or runs an embedded PGlite server in "phone only" mode) |
| Backend | `api/`: plain `node:http`, JSON files in `./data`, passkeys + device pairing, OAuth, scoped tokens | Next.js route handlers under `/api/v1/*` (diary, foods, barcode, recipes, body-weights, …), PostgreSQL via Drizzle |
| Health Connect | Native plugin: **reads** activities, **writes** exercise + weight | Native plugin: **writes** daily energy/macros/water, reads nothing |
| MCP | `mcp/`: stdio **and** Streamable HTTP server, scoped tokens, read and write tools | none (docs on using it with Claude Code) |
| Talks to the other | | `GET /api/v1/integration/summary` with a scoped token, built for openGym |
| Extras we probably gut | iOS, Apple Watch, Wear OS, Garmin, Zepp, Helm/k8s/Nix, website, fastlane, trainers, AI coach, catalogue media sizes | iOS, website, app-store docs, food-data import scripts we don't use |

**Conclusion:** use **openGym's frontend as the base of the app** (it is already a bundled, offline-first
Capacitor SPA with a Health Connect plugin) and add nutrition to it as a new module that talks to the
nutrition API. Keep openNutrition's backend (API and database) and drop its Next.js pages over time.

---

## Target architecture

```
                 phone (Android)                                    NAS (Unraid, Docker)
 ┌─────────────────────────────────────────┐          ┌───────────────────────────────────────────┐
 │ openForkLift app (Capacitor + React)     │  HTTPS   │ NPM  fit.example.com ─► gateway (nginx)      │
 │  • Lifting module   (from openGym)       │ ───────► │        /api/gym/*        ─► gym-api        │
 │  • Food module      (new, nutrition API) │ when     │        /api/nutrition/*  ─► nutrition-api ─► postgres
 │  • Health module    (Health Connect)     │ reachable│        /api/health/*     ─► health-api    ─► postgres
 │  • local store + outbox (offline-first)  │          │        /mcp              ─► mcp            │
 └──────────────▲──────────────────────────┘          └───────────────▲───────────────────────────┘
                │ Health Connect (on device only)                     │ later: Cloudflare Tunnel
   Google Health/Fit · openScale Sync · others                         │ (mcp.example.com, auth in front)
                                                                     Claude chat / Claude Code
```

### Target repo layout (reached step by step, not in one go)

```
apps/
  android/            the one app: React + Vite SPA + Capacitor android/ (grown from apps/gym/frontend)
services/
  gym-api/            from apps/gym/api
  nutrition-api/      from apps/nutrition (API routes + Drizzle schema; pages removed later)
  health-api/         new: stores Health Connect records (weights, body fat, steps, sleep, HR, …)
  mcp/                from apps/gym/mcp, extended with nutrition + health tools
  gateway/            nginx: one origin, routes /api/* to each service, serves the web build
packages/
  shared/             shared types, API clients, units, date handling
deploy/
  docker-compose.yml  the whole stack for the NAS
  .env.example
upstream/
  UPSTREAM.md         last reviewed upstream commits + notes on what we took
.github/workflows/    android release, service images, upstream digest
```

While moving, keep `apps/gym` and `apps/nutrition` building. Move a piece, make it run, commit, then delete
the old copy.

### Services: why separate, and what stays simple

- **Separate containers** per service so each can be rebuilt or restarted on its own, and so a later
  rewrite of one (e.g. gym-api moving off JSON files) doesn't touch the others.
- **One public origin** (`fit.example.com`) through the gateway: one TLS cert, one CORS story, and the app
  only needs one server address.
- **One user** (you). Multi-user, invites, trainers and admin screens can go. Auth: one long-lived,
  revocable **device token** per phone (openGym's pairing flow already does this) plus scoped tokens for
  MCP. Nutrition and health APIs accept the same token (validated by gym-api or a shared secret).
- **Databases:** Postgres for nutrition and health (one Postgres container, two databases). gym-api keeps
  its JSON files at first; moving it to Postgres is optional and later.

---

## Networking: home Wi-Fi and split-tunnel VPN

- App server address: `https://fit.example.com`. NPM already has the `*.example.com` wildcard cert, and
  AdGuard on the router already resolves `*.example.com` to the NAS (<NAS_IP>).
- **On the VPN, the split tunnel must include** the LAN (`<LAN_SUBNET>`, or just the NAS's address)
  **and** send DNS to the router (<ROUTER_IP>), or `fit.example.com` won't resolve away from home.
  _Open question: which VPN is it (WireGuard on the Merlin router, Tailscale, …)? The details depend on that._
- The app is **offline-first**: everything is written locally, queued in an outbox, and pushed when
  `GET /api/health` answers. Sync never blocks logging a set or a meal. openGym already works this way;
  the nutrition module has to be built the same way (openNutrition's web app is online-first).

---

## Building the APK and getting it onto the phone

### Recommended: GitHub Actions → GitHub Release → Obtainium

1. **Own app identity**: new application ID (e.g. `io.github.effcamp.forklift`), name and icon. Never ship as
   `ch.duartesantos.*`: that is the upstream author's identity and would clash with their APKs.
2. **Signing key**: generate one release keystore once, keep it in a password manager **and** a backup on
   the NAS, and store it in GitHub Actions secrets. Every update must be signed with the same key, or
   Android refuses to update and you have to uninstall (and lose local data).
3. **Workflow** `.github/workflows/android-release.yml`: on a tag `v*` → `npm ci` → build the web app →
   `npx cap sync android` → `./gradlew assembleRelease` → sign → attach `openforklift-<version>.apk` to a
   GitHub Release. openGym's `scripts/` and docs/APP_STORES.md show how upstream does this, so start from that.
4. **Obtainium** (Android app, free, F-Droid/GitHub): you give it a source URL (here the GitHub repo), it
   checks the Releases for new APKs, notifies you, and installs updates. No Play Store needed.
   - The repo is **private**, so Obtainium needs a GitHub **fine-grained token** with read-only
     *Contents* access to this one repo (Obtainium → Settings → GitHub credentials).
   - Alternative: publish release APKs to a separate public repo. Not needed for a personal app.
5. Phone settings: allow Obtainium to *install unknown apps*, and turn off Play Protect's scanning
   warnings for it if they nag.

### For fast development loops

- **Debug APK over Wi-Fi**: enable *Wireless debugging* on the phone, `adb pair` / `adb connect` from a
  machine with the Android SDK, then `npx cap run android` or `adb install -r app-debug.apk`. Debug builds
  use a different application ID suffix (`.debug`) so they can sit beside the release app.
- Most UI work doesn't need the phone at all: `npm run dev` in the browser, against the NAS services.
- _Decision: build debug APKs in CI only, or install the Android SDK in a dev container on the NAS
  (about 5–8 GB)? CI is enough to start._

---

## Health Connect

Health Connect is an **on-device** store with no server API, so the app must read it and upload.

- **Sources** write into Health Connect: Google Health/Fit and Fitbit (steps, sleep, heart rate,
  exercise), **openScale** (through openScale Sync, or openScale's own Health Connect export in newer
  versions) for weight and body composition, and others.
- **The app reads** the record types we want (weight, body fat, lean mass, steps, sleep, heart rate,
  resting HR, exercise sessions, nutrition, hydration) with a **changes token** (Health Connect's
  incremental sync), so each run only fetches what's new.
- **Background reads**: Android 14+ has a background-read permission; a WorkManager job (e.g. every few
  hours plus on app open) reads changes and queues them for upload.
- **health-api** stores the raw records keyed by Health Connect record ID (safe to re-upload, no
  duplicates) and exposes daily summaries.
- **Avoid loops**: the app also *writes* workouts and nutrition to Health Connect (both upstreams do).
  When reading, skip records whose data origin is our own package.
- Start from upstream's two native plugins (`apps/gym/frontend/android/…` and
  `apps/nutrition/mobile/android/…/OnHealthPlugin.java`) and merge them into one.

---

## Claude + MCP

1. **LAN first**: run openGym's MCP server (Streamable HTTP, scoped tokens) at `fit.example.com/mcp` and
   connect Claude Code to it. Add tools for nutrition (diary, targets, foods) and health (weights, sleep,
   steps, HR), each returning compact daily summaries so Claude can chart them.
2. **Remote (claude.ai and the phone app) later**: a `cloudflared` container exposing **only**
   `mcp.example.com` → mcp service. Claude's custom connectors need a public HTTPS URL with OAuth;
   openGym's api already has an OAuth module to build on. Optionally Cloudflare Access in front.
   Write tools stay off or need explicit scopes; read-only first.
3. Nothing else is exposed: the app's API stays LAN/VPN-only.

---

## Following upstream after gutting

Once we move and cut code, `git subtree pull` will conflict on nearly everything. So:

- Keep the `upstream-gym` and `upstream-nutrition` remotes for **reading** only.
- `upstream/UPSTREAM.md` records the last upstream commit we reviewed for each repo (today:
  openGym `97f0c91`, openNutrition `d49f618`).
- Review new work with:
  ```sh
  git fetch upstream-gym main
  git log --oneline 97f0c91..FETCH_HEAD -- api frontend mcp      # only the parts we still use
  git diff 97f0c91..FETCH_HEAD -- api/server.js                 # details
  ```
  Upstream's CHANGELOG.md files are the quickest summary.
- **Automate a weekly digest**: a GitHub Actions workflow (or a Claude scheduled task) that fetches both
  upstreams, summarizes new commits since the recorded ones, and opens an issue "Upstream digest
  <date>". Take what you want, reimplement it, then bump the recorded commits.
- Licence: both are AGPL-3.0. Keep their copyright notices; this repo stays AGPL. Don't use the upstream
  name, app ID or branding.

---

## Phases

Each phase ends with something working. Tick items off here as they're done.

### Phase 0: foundation (done 2026-12-13)
- [x] Repo with both upstreams as squashed subtrees, private on GitHub (`effcamp/openForkLift`)
- [x] Own Claude Code project on the NAS (`proj` / Remote Control)

### Phase 1: run upstream as-is on the NAS, learn what to keep
- [ ] Run openGym (api + web) and openNutrition (+ Postgres) with docker compose on the NAS
- [ ] Proxy hosts `gym.example.com` and `food.example.com` (temporary) through NPM
- [ ] Use both for a week (browser + upstream APKs pointed at the NAS) and list features to keep or gut
- [ ] Write `upstream/UPSTREAM.md`

### Phase 2: own app identity and the APK pipeline
- [ ] New app ID, name, icon; remove iOS and watch targets from the build
- [ ] Release keystore created, backed up, stored as GitHub secrets
- [ ] `android-release.yml`: tag → signed APK on a GitHub Release
- [ ] Obtainium installed and tracking the repo; first install on the phone
- [ ] App connects to `gym.example.com` at home and over the VPN

### Phase 3: gut
- [ ] Remove what Phase 1 marked as unneeded (candidates: iOS, watches, Helm/k8s/Nix, website,
      fastlane, trainers, multi-user/invites, AI coach, unused food importers)
- [ ] Each removal its own commit, so it is easy to revert

### Phase 4: monorepo restructure
- [ ] Move to `apps/android`, `services/*`, `deploy/`, `packages/shared` (layout above)
- [ ] Gateway + single `fit.example.com`, one docker compose for the whole stack
- [ ] One device token accepted by every service

### Phase 5: food in the app
- [ ] Nutrition module in the app: diary, barcode scan (openGym already has ML Kit scanning), foods,
      recipes, targets, built offline-first with an outbox
- [ ] Port UI from openNutrition's React components where it saves time
- [ ] Retire the openNutrition Next.js pages; nutrition-api is API only

### Phase 6: Health Connect
- [ ] One merged native plugin: read (changes token, background) and write (workouts, nutrition)
- [ ] health-api + Postgres; upload with dedupe by record ID
- [ ] openScale Sync and Google Health writing to Health Connect, verified end to end

### Phase 7: Claude
- [ ] MCP with lifting + nutrition + health read tools, on the LAN, used from Claude Code
- [ ] cloudflared + `mcp.example.com` + OAuth, added as a custom connector in Claude chat
- [ ] Charts: Claude-made artifacts first; in-app trends/dashboards later

### Phase 8: totally useless tracking
- [ ] Volume per muscle vs protein intake, sleep vs top-set RPE, weight trend vs calorie balance,
      and whatever else seems fun

---

## Open questions

1. Which VPN (WireGuard on the router, Tailscale, other)? It decides how DNS and the split tunnel get set up.
2. App ID and display name: `io.github.effcamp.forklift` / "ForkLift"?
3. Keep openGym's AI coach, or rely on Claude via MCP only?
4. Is gym-api on JSON files fine long-term, or move it to Postgres in Phase 4?
5. Which openScale setup: openScale's own Health Connect export, or the separate openScale Sync app?
