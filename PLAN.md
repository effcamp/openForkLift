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

**Decided 2026-12-13: this is a rewrite.** Most code gets rewritten for our needs, with upstream as the
reference and a source of code to port. The upstream copies in `apps/gym` and `apps/nutrition` stay
until each part is replaced, then they're deleted.

**Starting point:** model the app on **openGym's frontend** (it is already a bundled, offline-first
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
- **Database (decided): one Postgres container for everything**, one schema per service (`gym`,
  `nutrition`, `health`), each owned by its own service and DB user. openGym's JSON files are **not** kept:
  they're simple and easy to back up, but each save rewrites a whole file, they can't be queried or joined,
  and the whole point here (charts, MCP, "protein vs. volume") is querying lifting, food and health data
  together. Read-only views for cross-domain analytics, used by MCP. Backups: nightly `pg_dump` to the array.

---

## Networking: home Wi-Fi and split-tunnel VPN

> Hostnames and addresses here are placeholders (`example.com`, `<NAS_IP>`, `<LAN_SUBNET>`, `<ROUTER_IP>`).
> The real values live only in the deployment's `.env` on the NAS, never in the repo.

- App server address: `https://fit.example.com`. NPM already has the `*.example.com` wildcard cert, and
  AdGuard on the router already resolves `*.example.com` to the NAS (<NAS_IP>).
- **VPN: WireGuard on the Asus Merlin router**, already on the phone. For syncing at the gym, the phone's
  WireGuard peer config needs:
  - `AllowedIPs` that **include** the LAN (`<LAN_SUBNET>`, or at least the NAS `<NAS_IP>/32`),
    so traffic to the NAS goes through the tunnel;
  - `DNS = <ROUTER_IP>` (the router's AdGuard), so `fit.example.com` resolves to the NAS. Without it, public
    DNS doesn't know the name (it's LAN-only), and the app looks offline.
  - Check: on mobile data with WireGuard on, open `https://fit.example.com/api/health` in the phone's browser.
- The app is **offline-first**: everything is written locally, queued in an outbox, and pushed when
  `GET /api/health` answers. Sync never blocks logging a set or a meal. openGym already works this way;
  the nutrition module has to be built the same way (openNutrition's web app is online-first).

---

## Building the APK and getting it onto the phone

### Recommended: `release` branch → GitHub Actions → GitHub Release → Obtainium

```
feature branch ──PR──► main ──(promote when ready)──► release ──► CI: version, tag, build, sign,
                                                                   GitHub Release ──► Obtainium on the phone
```

1. **Own app identity**: new application ID (e.g. `io.github.effcamp.forklift`), name and icon. Never ship as
   `ch.duartesantos.*`: that is the upstream author's identity and would clash with their APKs.
2. **Signing key**: generate one release keystore once, keep it in a password manager **and** a backup on
   the NAS, and store it in GitHub Actions secrets. Every update must be signed with the same key, or
   Android refuses to update and you have to uninstall (and lose local data).
3. **Workflow** `.github/workflows/android-release.yml`: on **push to `release`** → work out the next
   version (see *Versioning*) → create tag `vX.Y.Z` → `npm ci` → build the web app → `npx cap sync android`
   → `./gradlew assembleRelease` → sign → publish a GitHub Release for the tag with
   `openforklift-<version>.apk` attached and release notes generated from the commits. openGym's
   `scripts/` and docs/APP_STORES.md show how upstream builds and signs, so start from that.
4. **Obtainium** (see below) watches the repo's Releases and installs the new APK.
5. Phone settings: allow Obtainium to *install unknown apps*, and turn off Play Protect's scanning
   warnings for it if they nag.

### Branches: `main` and `release`

No dev → staging → prod chain; two long-lived branches are enough for one person and one phone.

- **`main`**: everything lands here through PRs with green CI. Always builds, not necessarily shipped.
- **`release`**: what's on the phone. It only ever moves **forward to a commit already on `main`**;
  pushing to it is what ships a release.
- **Promote** with `git push origin main:release` (a fast-forward), or with a manually run
  *Promote to release* workflow (`workflow_dispatch`, so it can be done from the GitHub app on the phone).
  The workflow refuses if `release` has commits that aren't on `main`.
- **Nothing commits directly to `release`, not even CI.** The release workflow creates a tag but never
  commits a version bump back; otherwise `release` drifts from `main` and merges start going both ways.
- **Branch protection on `release`**: no force-push, no deletion; pushes only by the owner and the
  promote workflow.
- **Hotfixes**: fix on `main` through a PR, then promote again. Only if `main` holds unfinished work that
  mustn't ship, cherry-pick the fix onto `release` and promote `main` over it once it has caught up.

### Versioning

- The version is **computed at build time from tags and commits**, not stored in the repo: take the last
  `v*` tag and bump it from the Conventional Commits since then (`fix:` → patch, `feat:` → minor,
  `!`/`BREAKING CHANGE` → major). Tools such as git-cliff or semantic-release can do this; pick one in Phase 2.
- `versionName` = the tag without the `v` (`v1.4.0` → `1.4.0`), so Obtainium can match the installed
  version against the latest release.
- `versionCode` **must go up with every release** or Android refuses the update. Derive it from the
  version (`major*10000 + minor*100 + patch`) so it is reproducible.
- If there's nothing to release (no `feat`/`fix` since the last tag), the workflow stops without tagging.

### How Obtainium works

[Obtainium](https://github.com/ImranR98/Obtainium) is a free Android app that installs and updates apps
directly from where they're published (here GitHub Releases), with no Play Store.

1. Install it once from its GitHub releases or F-Droid, and allow it to *install unknown apps*.
2. *Add App* → paste `https://github.com/effcamp/openForkLift` → save. With the repo **public** it needs
   no token. (If it's private, Obtainium needs a fine-grained token with read-only *Contents* access.)
3. It checks the repo's Releases in the background. When a newer release has an APK attached, it notifies
   you and installs it with a tap. On recent Android versions it can usually update apps it installed
   itself without asking each time.

### Later, optional: a beta channel

If test builds on the phone become useful: every merge to `main` also publishes a GitHub **pre-release**
APK built with app ID `io.github.effcamp.forklift.beta` (installs beside the real app, own data). Add it in
Obtainium as a second entry from the same repo, with *include pre-releases* on and an APK filter for
`-beta`. Not needed to start.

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
  exercise), and **openScale → openScale Sync** (already on the phone) for weight and body composition.
  openScale talks Bluetooth to the scale; openScale Sync copies its measurements into Health Connect.

### One super fitness app? Yes, as a hub, not by absorbing everything

openForkLift becomes the **one app you open**: log lifts and food, and see weight, body composition,
sleep, steps and heart rate next to them. The other apps keep their jobs as **sensors** that feed
Health Connect:

| Keep separate | Why |
|---|---|
| openScale | Bluetooth protocols for dozens of scales, maintained by others. Re-doing that is a project of its own. |
| Google Health / Fitbit | Owns the watch/phone sensors; Health Connect is the only way in anyway. |

| Could absorb later | How |
|---|---|
| openScale Sync | Read openScale's data straight from its content provider (the same way openScale Sync does), and drop one app. Low priority: Health Connect already works. |

Absorbing openScale itself is possible (both are open source) but not worth it until everything else works.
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
- [ ] `FEATURES.md`: inventory of every upstream feature (from the code and docs), each marked
      keep / rewrite / cut, so the rewrite has a clear scope
- [ ] Use both for a week (browser + upstream APKs pointed at the NAS) and settle the inventory
- [ ] Write `upstream/UPSTREAM.md`

### Phase 2: own app identity and the APK pipeline
- [ ] New app ID, name, icon; remove iOS and watch targets from the build
- [ ] Release keystore created, backed up, stored as GitHub secrets
- [ ] `release` branch created from `main`, with branch protection (no force-push or deletion)
- [ ] `android-release.yml`: push to `release` → version from commits → tag → signed APK on a GitHub Release
- [ ] `promote-release.yml`: manual button that fast-forwards `release` to `main`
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

## Development practices

The repo is meant to be public, and done properly:

- **Branches + PRs**: `main` is protected; work happens on branches and merges through PRs with green CI.
  Small PRs, squash-merge. Releases ship by promoting `main` to the `release` branch (see *Building the
  APK*).
- **Commits**: Conventional Commits (`feat(gym-api): …`, `fix(android): …`); release notes and the version
  number are generated from them when `release` is pushed. With squash-merge, the **PR title** is the
  commit that counts, so it must follow the convention too.
- **CI on every PR**: lint, typecheck, unit tests per service and the app, build the Docker images and a
  debug APK; only the parts a PR touches.
- **Tests**: unit tests beside the code; API tests against a real Postgres (Testcontainers or a CI service);
  a few end-to-end checks for sync.
- **Tooling**: one package manager with workspaces (npm or pnpm), TypeScript everywhere new, shared
  ESLint/Prettier configs, `.editorconfig`, Renovate or Dependabot for updates.
- **Database**: versioned migrations only (Drizzle, as openNutrition already uses), never hand edits.
- **Docs**: README (what it is, how to run it), `docs/` for architecture decisions (short ADRs), CONTRIBUTING,
  SECURITY (how to report), CHANGELOG.
- **Secrets**: never in the repo; `.env.example` only; GitHub secrets for signing; secret scanning on.
- **Public repo hygiene**: keep NAS-specific values (LAN IPs, hostnames) in `.env`/deploy config, not in code.

## Decisions

| # | Question | Decision (2026-12-13) |
|---|---|---|
| 1 | VPN | WireGuard on the Asus Merlin router, already on the phone (see Networking) |
| 2 | App ID / name | `io.github.effcamp.forklift` / "ForkLift" |
| 3 | Keep the AI coach? | Decide in the `FEATURES.md` inventory (Phase 1); default is Claude via MCP only |
| 4 | gym data on JSON files? | No: one Postgres, schema per service |
| 5 | openScale | openScale → openScale Sync → Health Connect → our app. openForkLift is the hub; absorbing openScale Sync is optional later |
| 6 | Rewrite or adapt? | Rewrite, upstream as reference |
| 7 | Repo visibility | Public (pending) |
| 8 | Branching and releases | `main` + `release`. Work merges into `main`; promoting (fast-forward) `main` to `release` triggers version, tag, signed APK and GitHub Release; Obtainium installs it. No dev/staging/prod chain |
