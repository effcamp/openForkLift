# openForkLift: project plan

_Written 2026-12-13. A living document: update it as decisions are made._

## Goal

One Android app for lifting **and** food, backed by a few small self-hosted services on a home server, that:

1. works offline and syncs whenever the phone can reach the server (home Wi-Fi, or a VPN);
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
| MCP | `mcp/`: stdio **and** Streamable HTTP server, scoped tokens, read and write tools | none |
| AI | AI Coach: LLM providers, Claude Agent SDK, Codex CLI (removed, chore/remove-ai-coach) | AI meal photos, label reading and "describe with AI" via Anthropic, Ollama or any OpenAI-compatible API, plus a Claude Code bridge on the host (removed, chore/remove-ai-meal-photos) |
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
                 phone (Android)                                    home server (Docker)
 ┌─────────────────────────────────────────┐          ┌───────────────────────────────────────────┐
 │ openForkLift app (Capacitor + React)     │  HTTPS   │ proxy fit.example.com ─► gateway (nginx)     │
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
  docker-compose.yml  the whole stack for the server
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
  revocable **device token** per phone (the phone signs in once with the owner's password; docs/WAVE2_DESIGN.md) plus scoped tokens for
  MCP. Nutrition and health APIs accept the same token (validated by gym-api or a shared secret).
- **Database (decided): one Postgres container for everything**, one schema per service (`gym`,
  `nutrition`, `health`), each owned by its own service and DB user. openGym's JSON files are **not** kept:
  they're simple and easy to back up, but each save rewrites a whole file, they can't be queried or joined,
  and the whole point here (charts, MCP, "protein vs. volume") is querying lifting, food and health data
  together. Read-only views for cross-domain analytics, used by MCP. Backups: nightly `pg_dump` to the array.

---

## Networking

The phone reaches the server at home and, away from home, over a VPN; the app only needs one server
address (`https://fit.example.com` here). How the network, DNS, TLS and VPN are set up is specific to the
deployment and is kept outside this repo; real hostnames and addresses live only in the deployment's `.env`.

- The app is **offline-first**: everything is written locally, queued in an outbox, and pushed when
  `GET /api/health` answers. Sync never blocks logging a set or a meal. openGym already works this way;
  the nutrition module has to be built the same way (openNutrition's web app is online-first).

---

## Releases

```
feature branch ──PR──► main ──(run the Release workflow)──► checks ──► images ──► merge into release,
                                                            tag vX.Y.Z, GitHub Release, :stable
                                                            (later: signed APK on the Release ──► Obtainium)
```

How to run one, and the one-time setup, are in [docs/RELEASES.md](docs/RELEASES.md).

### Branches: `main` and `release`

No dev → staging → prod chain; two long-lived branches are enough for one person and one phone.

- **`main`**: everything lands here through PRs. Changes accumulate; not everything on `main` is shipped.
- **`release`**: what's shipped. It only ever receives **merge commits of `main`**, made by the
  *Release* workflow, each tagged `vX.Y.Z`.
- **Releasing** is a button: run *Release* (`.github/workflows/release.yml`, `workflow_dispatch`, also from
  the GitHub app on the phone) on `main`. In order, and each step only if everything before it passed:
  1. **plan**: work out the version (below); check that `main` merges into `release` cleanly and that
     the merge's files are exactly `main`'s. Nothing to release → stop.
  2. **checks**: format check, lint, typecheck and unit tests of every package; the gym frontend suite in 4 shards.
     The full suite runs here and not on every PR.
  3. **images**: build each service image and push it to GHCR as `:X.Y.Z` (below).
  4. **publish**: create the merge commit on `release`, tag it `vX.Y.Z`, push both atomically, publish
     the GitHub Release with notes generated from the commits, then move every image's `:stable` to `X.Y.Z`.
  So a red run leaves `release`, the tags, the Releases and `:stable` untouched.
- **Nothing else commits to `release`**: a ruleset lets only the release deploy key create, update or
  push it, and the same for `v*` tags. The workflow never commits a version bump back either.
- **Hotfixes**: fix on `main` through a PR, then release again. If `main` holds unfinished work that
  mustn't ship, put it behind a flag or revert it on `main` first; `release` never takes a commit
  that isn't on `main` (the plan step refuses one).
- **Test runs**: the *test release* box publishes `X.Y.Z-rc.<run>` images and a GitHub **pre-release**, and
  leaves `release` and `:stable` alone. Use it to try the pipeline itself.

### Versioning

- The version is **computed at release time from tags and commits**, not stored in the repo
  (`scripts/release-version.mjs`): take the highest `vX.Y.Z` tag and bump it from the Conventional Commits
  since then (`fix:` → patch, `feat:` → minor, `!`/`BREAKING CHANGE` → major). The first release is
  `v0.1.0`. Pre-release tags (`-rc.N`) never count as the last release.
- One version for everything: the images, the GitHub Release and (later) the APK.
- If there's nothing to release (no `feat`/`fix`/breaking commit since the last tag), the workflow stops.
- With squash-merge, the **PR title** is the commit that counts, so it must follow the convention.

### Images

One image per service, `ghcr.io/effcamp/forklift-<service>`, public, `linux/amd64` only:
`gym-api` (the one API, with nutrition's handlers, migrations, bundled food catalogue and one-off
import jobs in it), `gym-web` (nginx: the app and the gateway to the API and MCP) and the optional
`gym-mcp`. Tags: `X.Y.Z` (fixed) and `stable`
(the latest release). The compose files use `${FORKLIFT_VERSION:-stable}`, so a server follows `stable`
or pins a version. The labels are ours (source, licence, version, revision), not upstream's. Postgres
stays a stock image; the data lives in the server's volumes, never in our images.

A server learns about a new version from the GitHub Release (feed or notification) or by watching the
`stable` tag; how a given server does that is set up outside this repo.

### The APK (Phase 2)

1. **Own app identity**: new application ID (e.g. `io.github.effcamp.forklift`), name and icon. Never ship as
   `ch.duartesantos.*`: that is the upstream author's identity and would clash with their APKs.
2. **Signing key**: generate one release keystore once, keep it in a password manager **and** an offline
   backup, and store it in GitHub Actions secrets. Every update must be signed with the same key, or
   Android refuses to update and you have to uninstall (and lose local data).
3. **An `apk` job in `release.yml`**, beside `images` (done, #74): `scripts/release-apk.sh` builds the web
   app, syncs it, runs `assembleSideloadRelease` with `versionName` = the version and `versionCode` = the
   plan step's `version_code` (`major*10000 + minor*100 + patch`, so it always rises), checks the signature,
   and `publish` attaches `openforklift-<version>.apk` to the GitHub Release (docs/RELEASES.md, *The APK*).
4. **Obtainium** (see below) watches the repo's Releases and installs the new APK.
5. Phone settings: allow Obtainium to *install unknown apps*, and turn off Play Protect's scanning
   warnings for it if they nag.

### How Obtainium works

[Obtainium](https://github.com/ImranR98/Obtainium) is a free Android app that installs and updates apps
directly from where they're published (here GitHub Releases), with no Play Store.

1. Install it once from its GitHub releases or F-Droid, and allow it to *install unknown apps*.
2. *Add App* → paste `https://github.com/effcamp/openForkLift` → save. With the repo **public** it needs
   no token. (If it's private, Obtainium needs a fine-grained token with read-only *Contents* access.)
3. It checks the repo's Releases in the background. When a newer release has an APK attached, it notifies
   you and installs it with a tap. Test releases are pre-releases, which Obtainium skips by default.

### Later, optional: a beta channel

If test builds on the phone become useful: test releases also attach an APK built with app ID
`io.github.effcamp.forklift.beta` (installs beside the real app, own data). Add it in Obtainium as a
second entry from the same repo, with *include pre-releases* on and an APK filter for `-beta`.

## Getting test builds onto the phone

### For fast development loops

- **Debug APK over Wi-Fi**: enable *Wireless debugging* on the phone, `adb pair` / `adb connect` from a
  machine with the Android SDK, then `pnpm exec cap run android` or `adb install -r app-debug.apk`. Debug builds
  use a different application ID suffix (`.test`) so they can sit beside the release app.
- Most UI work doesn't need the phone at all: `pnpm dev` in the browser, against the self-hosted services.
- _Decided 2026-12-13: debug APKs are built on the dev machine, which has a JDK and the Android SDK
  (docs/DEV_ENVIRONMENT.md#building-the-android-app)._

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
  `apps/nutrition/mobile/android/…/OnHealthPlugin.java`, deleted with the WebView shell; git
  history has it) and merge them into one.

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
- [x] Claude Code set up to work on the repo

### Phase 1: run upstream as-is on the home server, learn what to keep
- [ ] Run openGym (api + web) and openNutrition (+ Postgres) with docker compose on the home server
- [ ] Proxy hosts `gym.example.com` and `food.example.com` (temporary) through the reverse proxy
- [x] `FEATURES.md`: inventory of every upstream feature (from the code and docs), each marked
      keep / rewrite / cut, so the rewrite has a clear scope
- [ ] Use both for a week (browser + upstream APKs pointed at the server) and settle the inventory
- [ ] Write `upstream/UPSTREAM.md`

### Phase 2: own app identity and the APK pipeline
- [x] New app ID `io.github.effcamp.forklift` and launcher name "ForkLift" (#31); iOS and watch targets removed (#32)
- [x] The app says ForkLift (in-app text, titles, manifest, widget, all locales; nutrition as "ForkLift Nutrition")
      and links use `forklift://`; upstream domains and links removed (#55). Internal identifiers, storage keys
      and backup file names keep their upstream names on purpose
- [ ] Own icon and logo mark (the wordmark already reads ForkLift)
- [x] Release keystore created, backed up, stored as GitHub secrets (#47; docs/RELEASES.md#android-signing-key;
      the Gradle build signs release builds when given it, #46)
- [x] `release` branch, rulesets on `release` and `v*` tags, Release workflow: checks → images on GHCR →
      merge into `release`, tag, GitHub Release (docs/RELEASES.md)
- [x] `apk` job in `release.yml` (#74): signed APK with the release's version on the GitHub Release
- [ ] Obtainium installed and tracking the repo; first install on the phone
- [ ] App connects to `gym.example.com` at home and over the VPN

### Phase 3: gut
- [x] Extra deployment targets: Helm, Kubernetes, Nix, Mac guide, both websites, the Cloudflare
      worker, the routines library, fastlane listings (2026-12-13). Deployment stays one basic
      docker compose, configured through `.env`.
- [ ] Remove the rest Phase 1 marked as unneeded (iOS, watches, trainers, multi-user/invites,
      AI coach, AI meal photos, exercise media, unused food importers)
- [x] iOS app (gym) and every watch: Apple Watch, Wear OS, Garmin, Zepp OS and the server's
      watch relay (2026-12-13, chore/remove-ios-and-watches)
- [x] Multi-user (gym): trainers, invites, admin dashboard, community library, OIDC and web guest
      mode. One profile per server: the first sign-up is the owner and closes sign-up; the admin
      socket and `recover.js` stay for lockout recovery (2026-12-14, chore/single-user)
- [ ] Each removal its own commit, so it is easy to revert

### Phase 4: monorepo restructure
- [ ] Move to `apps/android`, `services/*`, `deploy/`, `packages/shared` (layout above)
- [ ] Gateway + single `fit.example.com`, one docker compose for the whole stack
- [ ] One device token accepted by every service

### Phase 5: food in the app
- [ ] Nutrition module in the app: diary, barcode scan (the app's zxing-cpp scanner, CodeScannerPlugin, already reads EAN/UPC), foods,
      recipes, targets, built offline-first with an outbox
- [ ] Port UI from openNutrition's React components where it saves time
- [x] Retire the openNutrition Next.js pages; nutrition-api is API only (#110)

### Phase 6: Health Connect
- [ ] One merged native plugin: read (changes token, background) and write (workouts, nutrition)
- [ ] health-api + Postgres; upload with dedupe by record ID
- [ ] openScale Sync and Google Health writing to Health Connect, verified end to end

### Phase 7: Claude
- [ ] MCP with lifting + nutrition + health read tools, on the LAN, used from Claude Code. Lifting is there; food reading (2026-12-15, #211): `nutrition` token category, `tokenFood.*`, seven tools; logging meals is next
- [ ] cloudflared + `mcp.example.com` + OAuth, added as a custom connector in Claude chat
- [ ] Charts: Claude-made artifacts first; in-app trends/dashboards later

### Phase 8: totally useless tracking
- [ ] Volume per muscle vs protein intake, sleep vs top-set RPE, weight trend vs calorie balance,
      and whatever else seems fun

---

## Development practices

The repo is meant to be public, and done properly:

- **Branches + PRs**: `main` is protected; work happens on branches and merges through PRs.
  Small PRs, squash-merge. Releases ship by running the *Release* workflow (see *Releases*).
- **Commits**: Conventional Commits (`feat(gym-api): …`, `fix(android): …`); the release's version number and
  notes are generated from them. With squash-merge, the **PR title** is the commit that counts, so it must
  follow the convention too.
- **CI**: the full checks run in the *Release* workflow, before anything is published, not on every PR
  (decided 2026-12-13). Locally, run what a change touches (docs/DEV_ENVIRONMENT.md).
- **Dev environment**: agents work on a dedicated dev machine with full Docker, where they can run
  containers and Testcontainers freely. GitHub is the source of truth, so push branches. The machine's
  own setup is kept outside this repo. Each task gets its own git worktree with its own port block and
  Compose project (`scripts/worktree.mjs`, see docs/DEV_ENVIRONMENT.md), so several agents can run the
  whole app at once. _Decided 2026-12-13: no devcontainers for now_ (the dev machine is already the
  isolated environment; revisit for VS Code/Codespaces use from another machine).
- **Node.js 26** (the current LTS) everywhere: dev machine, CI and our images. It's pinned in `.nvmrc`.
  Every Dockerfile uses a Node 26 base (openNutrition's and gym-mcp's moved up from Node 22 on
  2026-12-13).
- **Tests**: unit tests beside the code; API tests against a real Postgres via Testcontainers
  (`packages/test-postgres`, decided 2026-12-13);
  a few end-to-end checks for sync.
- **Checking changes in the app**: Playwright in `e2e/`, on a phone-sized Chromium. Agents drive
  the running app with the Playwright CLI and record a video and trace of the session
  (`pnpm browse`, skill `validate-in-browser`); scripted specs run with `pnpm test`. Each
  worktree gets its own app port and browser session, so agents can check in parallel. Android
  (the app's WebView through Playwright's `_android` API) comes after the APK pipeline. See issue 12.
- **Tooling**: pnpm, enforced, with one workspace and one lockfile (decided 2026-12-13; see
  docs/DEV_ENVIRONMENT.md#pnpm), TypeScript everywhere new. Dependabot for updates, weekly with a
  7-day cooldown, and pnpm's `minimumReleaseAge` holds hand installs to the same week (decided
  2026-12-14, #99; see docs/DEPENDENCIES.md). One root config each for linting and formatting
  (decided 2026-12-14, [docs/LINTING.md](docs/LINTING.md)): **Oxlint** with type-aware rules
  (tsgolint) and a baseline of the problems the code already had, which only shrinks; **Biome**
  formats TypeScript files (JavaScript joins as it is converted). No ESLint or Prettier. `pnpm check`
  runs the format check, lint and type checks, as the Release workflow does.
- **TypeScript 7** (`tsc`, the native compiler, formerly tsgo) type-checks everything, in dev and in
  CI; one version for the workspace in the pnpm catalog. Type-aware lint rules run on tsgolint, which
  is built on the same TypeScript 7 release, so no TypeScript 6 is needed (no typescript-eslint).
- **Database**: versioned migrations only (Drizzle, as openNutrition already uses), never hand edits.
  Roll forward only (decided 2026-12-14): no down migrations or rollbacks; a bad migration is fixed by
  a new one.
- **Docs**: README (what it is, how to run it), `docs/` for architecture decisions (short ADRs), CONTRIBUTING,
  SECURITY (how to report), CHANGELOG.
- **Secrets**: never in the repo; GitHub secrets for signing; secret scanning on.
- **Environment** ([docs/ENV.md](docs/ENV.md)): root `.env` is committed with every non-secret dev default;
  gitignored `.env.local` holds overrides and secrets and wins. `pnpm dev*` loads both. `.env.runner`
  is reserved for CI.
- **Public repo hygiene**: keep deployment-specific values (LAN IPs, hostnames) in `.env`/deploy config, not in code.

## Decisions

| # | Question | Decision (2026-12-13) |
|---|---|---|
| 1 | VPN | Phone reaches the server over a VPN away from home; set up outside this repo |
| 2 | App ID / name | `io.github.effcamp.forklift` / "ForkLift" |
| 3 | Keep the AI coach? | **Decided: cut.** Removed (chore/remove-ai-coach). Coaching later through the MCP server, any provider (#20) |
| 4 | gym data on JSON files? | No: one Postgres, schema per service |
| 5 | openScale | openScale → openScale Sync → Health Connect → our app. openForkLift is the hub; absorbing openScale Sync is optional later |
| 6 | Rewrite or adapt? | Rewrite, upstream as reference |
| 7 | Repo visibility | Public (pending) |
| 8 | Where agents develop | A dedicated dev machine with full Docker (see Development practices) |
| 9 | Env files | Committed `.env` (defaults, no secrets) + gitignored `.env.local` (overrides, secrets) at the root, loaded by the root `package.json` scripts; worktrees also read the main checkout's `.env.local` |
| 10 | Branching and releases | `main` + `release`. Work accumulates on `main`; the manually run *Release* workflow tests `main`, builds and pushes the images, then merges `main` into `release` with a merge commit, tags `vX.Y.Z`, publishes the GitHub Release and moves `:stable`. Version from Conventional Commits. Only the release deploy key may push `release` and `v*` tags. amd64 images, public on GHCR. No dev/staging/prod chain |
| 11 | openGym names left after the rebrand (2026-12-14) | Renamed where a person or a deployment sees them: the compose project (`forklift`, one-time move in docs/UPGRADING.md), the MCP env (`FORKLIFT_URL`, `FORKLIFT_TOKEN`, `FORKLIFT_LOCALE`, `FORKLIFT_API_URL`; the `OPENGYM_*` names still read), the upload header (the server reads `X-ForkLift-Account` too; the app keeps sending `X-OpenGym-Account` until no 0.1.0 server is left, since that server's CORS allows only the old name), backup file names (`forklift-backup-*`; old ones still read and pruned), the admin socket, image label and frontend package. **Kept** where the name is stored data, since renaming would need a migration for nothing a person sees: files and IndexedDB/cache names on the phone, Health Connect record ids, window events and Android class names (a renamed widget provider drops placed widgets), and the token hash prefixes (`opengym-token:`, `opengym-refresh:`; changing them ends every token). Upstream's own docs under `apps/gym/` still say openGym. |
| 12 | API style (2026-12-14) | tRPC 11 with Zod 4 input schemas, served at `/api/trpc` (api/trpc/). Every field has a `.describe()`, so the same schemas can define the MCP tools. No OpenAPI adapter. One implementation per operation (server.ts `ops`); the REST routes stay beside the procedures until the app's client has moved to tRPC + TanStack Query, and as long as an older app may call them. Food is there too (`food.*`, api/trpc/food/): its schemas and answer types are one contract, which nutrition's operations (apps/nutrition/src/ops.ts) are compiled against and its REST handlers share. Login, sign-up, the password change, OAuth, media bytes and the food export stay REST. The app's side (2026-12-15): `frontend/src/lib/trpc.ts` (the typed client, over `lib/api.ts`) and `lib/query.ts` (TanStack Query for what the server answers; the training log stays in the store and its sync); screens move over by area. Food has (2026-12-15): `lib/food-queries.ts` and `lib/supplement-data.ts` say what is read and what a change asks again; `store/useFood.ts` keeps only what is the device's own, the units and the diary writes that wait without a connection. Gym records (2026-12-15): the sync goes over `sync.pull` and `sync.push` (`lib/sync-transport.ts`), and screens read the records with Query hooks over the store (`store/gym-records.ts`). The store and its per-record sync stay the truth, offline included; an edit is a plain store update, not a Query mutation, because what follows it (undo, a toast, a typed field) reads the result at once and a paused mutation would be a second outbox |
| 13 | Saved data (2026-12-15, #186) | The app checks what it loads with Zod Mini (`frontend/src/lib/saved-data.ts`): the saved copy, the phone's file, kept copies, backups and pulled records. Loose on purpose: only what a reader would break on or miscount with; unknown fields pass, so a newer app's data survives an older one. A broken record is mended or left out, the original kept on the device (Settings, Data & backup) and the server's copy left alone. Types stay in `types/model.ts`, tied to the schemas at compile time. The API's schemas are not reused in the app: they describe calls, not the profile, and bring all of Zod (98 KB gzipped against 7) |
| 14 | No TanStack DB (2026-12-15, #102) | Screens read through TanStack Query hooks; the store and its per-record sync stay the truth for the gym records. A trial of TanStack DB on them missed the bar: 68 KB gzip more on first load (limit 25), slower edits, 3 of 11 offline scenarios lost an edit, and only a release candidate. Results and when to look again: docs/perf/tanstack-db.md |
| 15 | Nutrition label reader (2026-12-15, #223) | On the phone, with PaddleOCR's small models on ONNX Runtime's WebAssembly (`frontend/src/lib/ocr.ts`, `label-parse.ts`), in a worker. No Google ML Kit (closed source), no vision model or server call: a label works in a shop without signal and no photo leaves the phone. On 22 label photos it read 129 of 146 values, Tesseract 68. Costs about 28 MB of app size, loaded only when a label is read. What it reads is a filled form to compare with the photo, with doubtful lines marked; it never corrects a number by itself |
