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

Both upstreams had more of this than expected (as of 2026-12-13):

| | openGym | openNutrition |
|---|---|---|
| UI | React 19 + Vite **SPA**, offline-first (one save: a file on the phone, localStorage in a browser) | Next.js (server-rendered), PWA |
| Android | Capacitor app, **bundles the UI**, works alone or synced to a server | Capacitor *shell* that opens the server's pages (or runs an embedded PGlite server in "phone only" mode) |
| Backend | `api/`: plain `node:http`, JSON files in `./data`, passkeys + device pairing, OAuth, scoped tokens | Next.js route handlers under `/api/v1/*` (diary, foods, barcode, recipes, body-weights, …), PostgreSQL via Drizzle |
| Health Connect | Native plugin: **reads** activities, **writes** exercise + weight | Native plugin: **writes** daily energy/macros/water, reads nothing |
| MCP | `mcp/`: stdio **and** Streamable HTTP server, scoped tokens, read and write tools | none |
| AI | AI Coach: LLM providers, Claude Agent SDK, Codex CLI (removed, chore/remove-ai-coach) | AI meal photos, label reading and "describe with AI" via Anthropic, Ollama or any OpenAI-compatible API, plus a Claude Code bridge on the host (removed, chore/remove-ai-meal-photos) |
| Talks to the other | | `GET /api/v1/integration/summary` with a scoped token, built for openGym |
| Extras we probably gut | iOS, Apple Watch, Wear OS, Garmin, Zepp, Helm/k8s/Nix, website, fastlane, trainers, AI coach, catalogue media sizes | iOS, website, app-store docs, food-data import scripts we don't use |

**Decided 2026-12-13: this is a rewrite.** Most code gets rewritten for our needs, with upstream as the
reference and a source of code to port. What was kept of the two copies is in `src/` since 2026-12-15
(#213); git history has the rest.

**Starting point:** model the app on **openGym's frontend** (it is already a bundled, offline-first
Capacitor SPA with a Health Connect plugin) and add nutrition to it as a new module that talks to the
nutrition API. Keep openNutrition's backend (API and database) and drop its Next.js pages over time.

---

## Architecture

One app, one API with one Postgres, and an optional MCP server, behind one address. How the parts fit is in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), and where things live in
[CLAUDE.md](CLAUDE.md#where-things-live).

```
 phone (Android)                             home server (Docker, deploy/docker-compose.yml)
 ┌──────────────────────────────┐   HTTPS   ┌──────────────────────────────────────────┐
 │ ForkLift (Capacitor + React) │  when     │ web (nginx): the app, /api ─► api ─► db  │
 │  lifting, food, health       │ reachable │                       /mcp ─► mcp ─► api │
 │  local store, offline-first  │ ────────► │                              (optional)  │
 └──────────────▲───────────────┘           └───────────────▲──────────────────────────┘
                │ Health Connect (on device only)           │ later: a public address for /mcp only
   Google Health/Fit, openScale Sync, others                Claude
```

What was decided, and holds:

- **One API, not one service per domain.** The first plan had separate gym, nutrition and health services.
  Wave 3 put food in the gym's API: one sign-in, one database, one thing to deploy. Health records go there
  too. The MCP server stays a container of its own, because it may face the internet and holds no data.
- **One public origin** through nginx: one certificate, and the app needs one address.
- **One user.** One password, a revocable device token per phone, scoped tokens for programs.
- **One Postgres for everything**, a schema per domain, so that lifting, food and health can be read
  together (charts, MCP).
- **A monorepo with three kinds of code** (decided 2026-12-15, #213): `src/apps`, `src/services` and
  `src/packages`. Apps and services import packages, never each other. Everything that is not code (images,
  Compose, nginx) is in `deploy/`.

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
feature branch ──PR──► main ──(every merge, #272)──► checks ──► images ──► merge into release,
                                                            tag vX.Y.Z, GitHub Release, :stable
                                                            signed APK ──► the app updates itself
```

How to run one, and the one-time setup, are in [docs/RELEASES.md](docs/RELEASES.md).

### Branches: `main` and `release`

No dev → staging → prod chain; two long-lived branches are enough for one person and one phone.

- **`main`**: everything lands here through PRs, and every merge is released (decided 2026-12-15, #272;
  on while the repository variable `AUTO_RELEASE` is `true`). Unfinished work stays in its PR.
- **`release`**: what's shipped. It only ever receives **merge commits of `main`**, made by the
  *Release* workflow, each tagged `vX.Y.Z`.
- **Releasing** is the *Release* workflow (`.github/workflows/release.yml`), started by the merge or by hand
  (also from the GitHub app on the phone). In order, and each step only if everything before it passed:
  1. **plan**: work out the version (below); check that `main` merges into `release` cleanly and that
     the merge's files are exactly `main`'s. Nothing to release → stop.
  2. **checks**: format check, lint, typecheck and unit tests of every package; the gym frontend suite in 4 shards,
     and core's and the app's again in two other time zones; the Android app's Java tests.
     The same checks run on every PR (`checks.yml` is the one list).
  3. **images**: build each service image and push it to GHCR as `:X.Y.Z` (below), then start them
     together, on an empty database and on one the last release left (#507).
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
  since then (`feat:` → minor, `!`/`BREAKING CHANGE` → major, anything else that changes what runs →
  patch). The first release is
  `v0.1.0`. Pre-release tags (`-rc.N`) never count as the last release.
- One version for everything: the images, the GitHub Release and (later) the APK.
- If there's nothing to release (only docs, tests, CI or chores since the last tag), the workflow stops.
- With squash-merge, the **PR title** is the commit that counts, so it must follow the convention.

### Images

One image per service, `ghcr.io/effcamp/forklift-<service>`, public, `linux/amd64` only:
`gym-api` (the one API, with nutrition's handlers, migrations, bundled food catalogue and one-off
import jobs in it), `gym-web` (nginx: the app and the gateway to the API and MCP) and the optional
`gym-mcp`. Tags: `X.Y.Z` (fixed) and `stable`
(the latest release). GHCR holds the latest release and the one before it; each release deletes older images
(`clean-images.yml`). The compose files use `${FORKLIFT_VERSION:-stable}`, so a server follows `stable`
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
   app, syncs it, runs `assembleRelease` with `versionName` = the version and `versionCode` = the
   plan step's `version_code` (`major*1000000 + minor*1000 + patch`, so it always rises), checks the signature,
   and `publish` attaches `openforklift-<version>.apk` to the GitHub Release (docs/RELEASES.md, *The APK*).
4. **The app updates itself** (#272, [docs/design/APP_UPDATES.md](docs/design/APP_UPDATES.md)): it follows
   the version its server runs and installs the new APK while nobody uses it. Decided 2026-12-15, in
   place of Obtainium, which knows nothing of the server's version and asks for a tap each time.
5. Phone settings: allow ForkLift to *install unknown apps* once.

### Later, optional: a beta channel

If test builds on the phone become useful: test releases also attach an APK built with app ID
`io.github.effcamp.forklift.beta` (installs beside the real app, own data).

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
  ForkLift also reads one kind of scale itself (below). Both may run side by side: a weigh-in counts once.

### One super fitness app? Yes, as a hub, not by absorbing everything

openForkLift becomes the **one app you open**: log lifts and food, and see weight, body composition,
sleep, steps and heart rate next to them. The other apps keep their jobs as **sensors** that feed
Health Connect:

| Keep separate | Why |
|---|---|
| openScale, for any scale but the one below | Bluetooth protocols for dozens of scales, maintained by others. Re-doing that is a project of its own. |
| Google Health / Fitbit | Owns the watch/phone sensors; Health Connect is the only way in anyway. |

| Could absorb later | How |
|---|---|
| openScale Sync | Read openScale's data straight from its content provider (the same way openScale Sync does), and drop one app. Low priority: Health Connect already works. |

**One scale of our own** (decided 2026-12-22, decision 25). ForkLift reads the QN scales (Renpho and others that
call themselves "QN-Scale") itself, with openScale's code for just those, so that a weigh-in needs one app and no
tap. In steps:

1. A try-out, off by default (Settings, *Your scale*): it finds the scale, connects and shows the weight and
   every value openScale gives. Nothing is saved. How it works: [docs/design/SCALE.md](docs/design/SCALE.md).
2. Save the weigh-ins, with all their values, and bring in openScale's history from its content provider. Built on step 8
   of the sync rewrite (#502), where each weigh-in is a record of its own (#540).
3. Retire openScale and openScale Sync as the source of weigh-ins.

Until step 2 has proven itself with the real scale, openScale and Health Connect stay beside it.
- **The app reads** every record type it may (issue #412, off until switched on), the history once and then
  with a **changes token** (Health Connect's incremental sync), so each run only fetches what's new.
- **Only while the app is open.** No background-read permission: a phone opened every few days misses
  nothing, since a token lives 30 days.
- **The API** stores the raw records in `health.records`, keyed by Health Connect record ID (safe to
  re-upload, no duplicates): [docs/HEALTH_DATA.md](docs/HEALTH_DATA.md). Tokens and the MCP server read them (`tokenHealth.*`), as days, samples or
  records; the app's own screens do not yet.
- **Avoid loops**: the app also *writes* workouts and nutrition to Health Connect (both upstreams do).
  The server's copy keeps those with their origin; whatever reads it leaves out our own package.
- Start from upstream's two native plugins (`src/apps/android/…` and
  openNutrition's `OnHealthPlugin.java`, deleted with the WebView shell; git
  history has it) and merge them into one.

---

## Claude + MCP

1. **LAN first**: run openGym's MCP server (Streamable HTTP, scoped tokens) at `fit.example.com/mcp` and
   connect Claude Code to it. Add tools for nutrition (diary, targets, foods) and health (weights, sleep,
   steps, HR), each returning compact daily summaries so Claude can chart them.
2. **Remote (claude.ai and the phone app)**: a `cloudflared` container (compose profile `tunnel`)
   exposing **only** web's public door at `mcp.example.com`: `/mcp`, the OAuth documents and the
   token endpoints. The OAuth server is Better Auth's (#240, `grants.ts`); the authorize step and
   the consent page stay on the VPN address, in the owner's browser. Only Claude's metadata
   documents may sign in, registration is off, the consent page starts read only
   (docs/MCP_REMOTE.md).
3. Nothing else is exposed: the app's API stays LAN/VPN-only.

---

## Following upstream after gutting

Once we move and cut code, `git subtree pull` will conflict on nearly everything. So:

- Keep the `upstream-gym` and `upstream-nutrition` remotes for **reading** only.
- `upstream/UPSTREAM.md` records the last upstream commit we reviewed for each repo (today:
  openGym `97f0c91`, openNutrition `d49f618`).
- Review new work with:
  ```sh
  git fetch --no-tags upstream-gym main        # their tags would hide ours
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
- [x] Own icon and logo mark (#60)
- [x] Release keystore created, backed up, stored as GitHub secrets (#47; docs/RELEASES.md#android-signing-key;
      the Gradle build signs release builds when given it, #46)
- [x] `release` branch, rulesets on `release` and `v*` tags, Release workflow: checks → images on GHCR →
      merge into `release`, tag, GitHub Release (docs/RELEASES.md)
- [x] `apk` job in `release.yml` (#74): signed APK with the release's version on the GitHub Release
- [x] First install on the phone; updates come from the app itself (#272)
- [ ] App connects to `gym.example.com` at home and over the VPN

### Phase 3: gut
- [x] Extra deployment targets: Helm, Kubernetes, Nix, Mac guide, both websites, the Cloudflare
      worker, the routines library, fastlane listings (2026-12-13). Deployment stays one basic
      docker compose, configured through `.env`.
- [x] Remove the rest Phase 1 marked as unneeded (iOS, watches, trainers, multi-user/invites,
      AI coach, AI meal photos, exercise media); #57 has the list
- [x] iOS app (gym) and every watch: Apple Watch, Wear OS, Garmin, Zepp OS and the server's
      watch relay (2026-12-13, chore/remove-ios-and-watches)
- [x] Multi-user (gym): trainers, invites, admin dashboard, community library, OIDC and web guest
      mode. One profile per server: the first sign-up is the owner and closes sign-up; the admin
      socket and `recover.js` stay for lockout recovery (2026-12-14, chore/single-user)
- [x] Each removal its own commit, so it is easy to revert

### Phase 4: monorepo restructure
- [x] Move to `src/apps`, `src/services`, `src/packages` and `deploy/` (#213, 2026-12-15)
- [x] Remove the copies at the old paths in `apps/gym`, a release after the move (#213, 2026-12-17)
- [x] One address and one docker compose for the whole stack (#110)
- [x] One device token for everything (#68)

### Phase 5: food in the app
- [x] Nutrition module in the app: diary, barcode scan, foods, recipes, targets, built offline-first with an
      outbox (Wave 3, #73 to #115)
- [x] Retire the openNutrition Next.js pages; food runs in the one API (#110)
- [x] The pantry: shopping put away with a scanner that stays open, then logged or cooked from (docs/design/PANTRY.md)
- [x] A food's own page with a note and pictures, and "Correct it" for a catalogue food (docs/design/FOOD_DETAILS.md)
- [x] A serving in ml stays ml, and a person says once what a cup of a food weighs (#575, docs/FOOD_DATA.md, docs/design/FOOD_DETAILS.md)

### Phase 6: Health Connect
- [ ] One merged native plugin: read (changes token) and write (workouts, nutrition)
- [x] Health records in the API and Postgres; upload with dedupe by record ID (#412)
- [x] Read them with a token or over MCP: overview, days, samples, records, a bulk export (#412, step 5)
- [ ] Stats from the server's copy (#412, step 5)
- [x] Minutes in the heart rate zones by week and month, and the heart rate of a day (#603, docs/HEALTH_DATA.md#heart-rate-zones)
- [x] The heart rate over a finished workout, with its sets marked (#603, docs/HEALTH_DATA.md#heart-rate-zones)
- [x] The resting heart rate over months (#603, docs/HEALTH_DATA.md#heart-rate-zones)
- [ ] openScale Sync and Google Health writing to Health Connect, verified end to end
- [x] The scale over Bluetooth, step 1: a try-out that shows a weigh-in and saves nothing
- [x] The scale over Bluetooth, step 2: save the weigh-ins and take over openScale's history (#540)
- [x] What the scale says over time, on a page of its own in Stats, with one rule for what counts as a change (#587)
- [ ] The scale over Bluetooth, step 3: no more openScale
- [x] Walks another app saved are suggested on Home, and an added one counts as cardio (#594, docs/design/WALKS.md)

### Phase 7: Claude
- [ ] MCP with lifting + nutrition + health read tools, on the LAN, used from Claude Code. Lifting is there; food reading (2026-12-15, #211): `nutrition` token category, `tokenFood.*`, seven tools to read and three to log, change and delete; recipes read, created and changed, and foods added, corrected, given a portion, a weight per cup or a name of one's own (2026-12-24, #576). Health reading (2026-12-21, #412): `health` and `cycle` categories, `tokenHealth.*`, five tools
- [ ] cloudflared + `mcp.example.com` + OAuth, added as a custom connector in Claude chat. Repo side done (#210: Better Auth OAuth, public door, `tunnel` profile); left: the Cloudflare tunnel and a first connection from claude.ai
- [ ] Charts: Claude-made artifacts first; in-app trends/dashboards later

### Phase 8: totally useless tracking
- [ ] Volume per muscle vs protein intake, sleep vs top-set RPE, weight trend vs calorie balance (done:
      docs/design/FOOD_AND_WEIGHT.md, issue #335; strength beside it is next),
      and whatever else seems fun

---

## Development practices

The repo is meant to be public, and done properly:

- **Branches + PRs**: `main` is protected; work happens on branches and merges through PRs.
  Small PRs, squash-merge. Releases ship by running the *Release* workflow (see *Releases*).
- **Commits**: Conventional Commits (`feat(api): …`, `fix(android): …`); the release's version number and
  notes are generated from them. With squash-merge, the **PR title** is the commit that counts, so it must
  follow the convention too.
- **CI**: the full checks run on every PR (`pr.yml`) and again in the *Release* workflow, before anything
  is published (decided 2026-12-15 with continuous deployment, #272; until then only at a release).
  Locally, run what a change touches (docs/DEV_ENVIRONMENT.md).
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
  (`src/packages/test-postgres`, decided 2026-12-13);
  a few end-to-end checks for sync.
- **Checking changes in the app**: Playwright in `e2e/`, on a phone-sized Chromium. Agents drive
  the running app with the Playwright CLI and record a video and trace of the session
  (`pnpm browse`, skill `validate-in-browser`); scripted specs run with `pnpm test`. Each
  worktree gets its own app port and browser session, so agents can check in parallel. What only
  the phone shows is checked the same way on an Android emulator, one session at a time (`pnpm phone`,
  e2e/README.md). See issues 12 and 38.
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
- **Docs**: README (what it is, how to run it) and `docs/` (docs/README.md lists every guide). Release
  notes are the GitHub Releases.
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
| 5 | openScale | openScale → openScale Sync → Health Connect → our app. openForkLift is the hub; absorbing openScale Sync is optional later. Partly reopened 2026-12-22: see 25 |
| 6 | Rewrite or adapt? | Rewrite, upstream as reference |
| 7 | Repo visibility | Public (pending) |
| 8 | Where agents develop | A dedicated dev machine with full Docker (see Development practices) |
| 9 | Env files | Committed `.env` (defaults, no secrets) + gitignored `.env.local` (overrides, secrets) at the root, loaded by the root `package.json` scripts; worktrees also read the main checkout's `.env.local` |
| 10 | Branching and releases | `main` + `release`. Since 2026-12-15 (#272) every merge into `main` releases; before that the workflow was run by hand. The *Release* workflow tests `main`, builds and pushes the images, then merges `main` into `release` with a merge commit, tags `vX.Y.Z`, publishes the GitHub Release and moves `:stable`. Version from Conventional Commits. Only the release deploy key may push `release` and `v*` tags. amd64 images, public on GHCR. No dev/staging/prod chain |
| 11 | openGym names left after the rebrand (2026-12-14) | Renamed where a person or a deployment sees them: the compose project (`forklift`, one-time move in docs/UPGRADING.md), the MCP env (`FORKLIFT_URL`, `FORKLIFT_TOKEN`, `FORKLIFT_LOCALE`, `FORKLIFT_API_URL`), the upload header (`X-ForkLift-Account`), backup file names (`forklift-backup-*`; old ones still read and pruned), the admin socket, image label and frontend package. **Kept** where the name is stored data, since renaming would need a migration for nothing a person sees: files and IndexedDB/cache names on the phone, Health Connect record ids, window events and Android class names (a renamed widget provider drops placed widgets), and the token hash prefixes (`opengym-token:`, `opengym-refresh:`; changing them ends every token). |
| 12 | API style (2026-12-14) | tRPC 11 with Zod 4 input schemas, served at `/api/trpc` (`src/services/api/trpc`). Every field has a `.describe()`, so the same schemas can define the MCP tools. No OpenAPI adapter. One implementation per operation (server.ts `ops`); the gym's REST routes the procedures replaced were removed on 2026-12-15 (#218), once every app and server was on 0.4.0: app and server are updated together, and nothing is kept for an older one. Food is there too (`food.*`, `src/packages/contract/food`): its schemas and answer types are one contract, which nutrition's operations (src/packages/food/ops.ts) are compiled against; its REST handlers went with the gym's routes. Login, sign-up, the password change, OAuth, media bytes and the food export stay REST. The app's side (2026-12-15): `src/apps/client/lib/trpc.ts` (the typed client, over `lib/api.ts`) and `lib/query.ts` (TanStack Query for what the server answers; the training log stays in the store and its sync); screens move over by area. Food has (2026-12-15): `lib/food-queries.ts` and `lib/supplement-data.ts` say what is read and what a change asks again; `store/useFood.ts` keeps only what is the device's own, the units and the diary writes that wait without a connection. Gym records (2026-12-15): the sync goes over `sync.pull` and `sync.push` (`lib/sync-transport.ts`), and screens read the records with Query hooks over the store (`store/gym-records.ts`). The store and its per-record sync stay the truth, offline included; an edit is a plain store update, not a Query mutation, because what follows it (undo, a toast, a typed field) reads the result at once and a paused mutation would be a second outbox |
| 13 | Saved data (2026-12-15, #186) | The app checks what it loads with Zod Mini (`src/apps/client/lib/saved-data.ts`): the save, kept copies, backups and pulled records. Loose on purpose: only what a reader would break on or miscount with; unknown fields pass, so a newer app's data survives an older one. A broken record is mended or left out, the original kept on the device (Settings, Data & backup) and the server's copy left alone. Types stay in `src/packages/core/model.ts`, tied to the schemas at compile time. The API's schemas are not reused in the app: they describe calls, not the profile, and bring all of Zod (98 KB gzipped against 7) |
| 14 | No TanStack DB (2026-12-15, #102) | Screens read through TanStack Query hooks; the store and its per-record sync stay the truth for the gym records. A trial of TanStack DB on them missed the bar: 68 KB gzip more on first load (limit 25), slower edits, 3 of 11 offline scenarios lost an edit, and only a release candidate. Results and when to look again: docs/perf/tanstack-db.md |
| 15 | Nutrition label reader (2026-12-15, #223) | On the phone, with PaddleOCR's small models on ONNX Runtime's WebAssembly (`src/apps/client/lib/ocr.ts`, `label-parse.ts`), in a worker. No Google ML Kit (closed source), no vision model or server call: reading needs no signal and no photo leaves the phone (saving the food still needs the server). On 22 label photos it read 129 of 146 values, Tesseract 68. Costs about 28 MB of app size, loaded only when a label is read. What it reads is a filled form to compare with the photo, with doubtful lines marked; it never corrects a number by itself |
| 16 | Problem reports (2026-12-15, #271) | The app sends a report (picture, the last steps, how Android ended the last run) to the server, which makes it a public issue of this repository, the picture on the branch `report-pictures`. Public is fine while one person uses the app; masking pictures is #283. The GitHub token is on the server only. Agents can also read reports through the MCP server. Text that is not the app's own is never recorded. No screen recording for now. [docs/PROBLEM_REPORTS.md](docs/PROBLEM_REPORTS.md) |
| 17 | Usage counts (2026-12-15) | Built in, not PostHog, Umami or Plausible: one table of counts per day, screen and button on the owner's server, read by agents with the MCP tool `get_app_usage`. Off unless `USAGE_STATS` is set. Those tools compare many users and are another stack to run, or send the data to a company. Look again if the app ever has many users. docs/USAGE_STATS.md |
| 18 | Sign-in, day notes and sync (Waves 2 and 3, 2026-12-14) | One owner per server with one password; browsers get a session, phones a device token that ends after 180 days unused, and a lost password is set again on the server itself. One note per day, about the day and not about training or food; only its *tag* (sick, travelling, rest, injured) excuses a missed workout from the reminder, a line of text does not. The profile syncs record by record and the later edit of a record wins whole, not field by field. docs/ARCHITECTURE.md, docs/design/SYNC.md |
| 19 | Dates and times (2026-12-14, #92) | Every day starts at local midnight, food included: no setting for it (the food diary's "A new food day starts at" was removed; days already logged stay as they are). An instant is shown in the device's current zone, and no zone is stored on records. A device stamps its edits on the server's clock |
| 20 | Health data on the server (2026-12-21, #412) | Reverses "vitals stay on the phone" (upstream's choice, kept until now): with one switch, off by default, the app sends everything Health Connect lets it read, with its history, to the owner's server. Health Connect is not a safe archive (a new phone starts empty) and nothing else can read it. Kept raw in `health.records`, every source and ForkLift's own records included, with Health Connect's daily step total beside them; what to count is decided on reading. A deletion marks the row. No retention limit. In the Postgres dump, not in the profile, its backup or the exports; tokens and the MCP server only with Decision 21. Foreground only, no workout routes, no medical records. The vitals the app shows still come from the phone. docs/HEALTH_DATA.md |
| 21 | Who reads the health data (2026-12-21, #412) | API tokens and assistants, read only, with a category of their own (`health`), off by default and never part of a token or connection made before. The consent page leaves it off even when the assistant asks. Cycle tracking and sexual activity are a second category (`cycle`): reproductive health is not what somebody means who shares their sleep and heart rate. A day's numbers are made when read, from one app each (most days first, ForkLift's own copies last, or the one asked for), never added up between apps; missing stays missing. No summary tables: a year is a few seconds on a small server, helped by one generated column (`health.records.readings`). docs/HEALTH_DATA.md |
| 22 | One browser tab at a time (2026-12-21, #502) | The phone comes first, so the sync has no code for several tabs: the browser's lock lets one tab run the app, and another one offers *Use it here* (`src/apps/client/lib/one-tab.ts`, docs/design/SYNC.md). On plain http there is no lock, and every tab opens |
| 23 | Switching kg and lb takes a connection (2026-12-21, #502) | The server converts the whole profile at once and by its own clock, and every device follows with what only it has. Two devices that each converted the same records by themselves, at times of their own, was where most of the hard cases came from (#442, #470). A phone without a server still switches by itself (docs/design/SYNC.md) |
| 24 | One save on the device (2026-12-22, #502) | The copy, what the sync knows of it, the account and the server are one save, written whole on every change: on the phone a file forced to the disk by a small plugin of our own, in a browser one localStorage key. A dozen keys and four files that could disagree after a stop or a full disk were where most of the hard cases of a start came from. A phone without room goes on and says so; a browser stops (docs/design/SYNC.md, *One save*) |
| 25 | Our own scale (2026-12-22) | ForkLift reads the QN scales itself over Bluetooth, with openScale's protocol and formulas ported for only those, first as a try-out that saves nothing. Another scale is one more driver behind the same seam, added when somebody has one. Since #540 it saves them, and brings in openScale's history; openScale → Health Connect may run beside it until step 3 |
| 26 | Edits are written down, not worked out (2026-12-22, #502) | The app notes each edit when it is made, with its time, and syncs with one call; the later edit of a record wins, on every device and after a restore. Until then it compared its copy with hashes of what the server had, so anything missing counted as deleted, and each hard case needed a rule of its own. What loses is kept under Settings, Data & backup (docs/design/SYNC.md) |
| 27 | A sign-in adds, it does not merge (2026-12-22, #502) | "Add them" sends what only this device has, by the rule of every edit, and what the account has too stays as it is there; the other version is set aside. Two whole profiles merged field by field had rules of their own, which the rest of the sync no longer has. A sign-out keeps the whole save when anything waits, food included, and the next sign-in goes on from it (docs/design/SYNC.md, *Signing in*) |
| 28 | A backup and a reset are edits (2026-12-23, #502) | "Merge them in" adds what is missing and leaves everything else, "Replace" deletes only what was here as the question came, and "Reset everything" also takes what this device had not heard of. All of it waits in the save like any edit, so it needs no connection and survives a restart. The profile keeps its unit, and a backup in the other one is converted. With that the last merge of two whole profiles is gone (docs/design/SYNC.md, *Backups and "Reset everything"*) |
| 29 | One place says what is synced, and a weigh-in is a record of its own (2026-12-23, #502) | A new list, map or setting is one line in `src/packages/core/synced.ts` and its type; the records, checks, defaults, backups and what a token may read follow from it. It was up to 25 places before, most of them easy to forget. Each reading of a day has an id that never changes, so two of one day both stay and a correction is an edit; what a scale measures besides is kept on it, and a deleted one is remembered. An app from before waits for its update (docs/design/SYNC.md, *Weigh-ins*) |
| 30 | The check-in is daily, records and doesn't comment (2026-12-23, #550) | It came only before a workout, after the decision to train and never on a rest day. Now it is a card on Home once a day, optional, and a workout asks only on a day without an answer. It can say where it is sore, by buttons in the order of a body. The recovery estimate counts that as a nudge of at most a day of rest that wears off in a day; what gives advice (Home's recovery tip, the session builder) doesn't. No sentence says what an answer means, so that it influences nobody before the gym (docs/design/FATIGUE_SETS_MODEL.md, *The daily check-in*) |
| 31 | The sync rewrite is done (2026-12-23, #502) | One save, one list of edits, one call and one rule: the later edit wins. With the last step the old calls, their version numbers and stored answers, and the server's one-time import are gone, and so is most of what only older apps needed. What stays for them is reading their save once (`store/profile/before.ts`), since a phone or a browser can turn up late with a workout nobody else has, and reading backup files of every version. v1.3.0 and older don't run on the database after it, and a server from before the records has to start v1.3.0 once on its way (docs/design/SYNC.md, docs/UPGRADING.md) |
| 32 | Body measurements have a guided round, typed or from a tape with a button (2026-12-24, #552) | Fourteen spots, one per screen with a picture of our own, each measured twice, left and gone on with the same day. What counts is in the day's entry; the single tries are kept beside it, and the flexed arms as custom fields, because an app that is not updated yet drops a field it doesn't know from every day it saves. A spot can have a picture and a note of where exactly the tape goes, for the owner alone; the first picture stays until it is replaced, so that the place doesn't wander. A difference counts as a change only when it is more than the measuring error, from one's own repeated tries or a general figure for the spot. A RENPHO RF-BMF01 tape can give the numbers with its own button, read from published notes before the tape was there; it is on for one round at a time, and the scale waits as long (docs/design/MEASURING.md) |
| 33 | A loop is planned a day at a time, and keeps its place (2026-12-24, #586) | Lift shows the next seven days of a loop: what is set, and "Open" for the rest, with the next one named only on the first open day, because the others move with the training. No second planner and no new list: a set day is the `dayPlan` that was there. What is trained ahead counts for the part it belongs to; for that the running part keeps from when each routine counts (`queue.from`). Whether a set day is done is read from the log on every device and never written down, so no finish and no sync deletes a plan: beside it stands from when a workout can count for it (`planSince`), and a plan without that, from an older app, follows the rule of before. A changed loop goes on from the same routine, and only a routine that left the loop loses its set days. "Rest today" moves a workout set for today to the next day, with the set ones after it, until a rest or an open day takes it (#639); one that was only next in the loop stays next (`src/packages/core/rotation.ts`, `day-plans.ts`, `coming-days.ts`, `rest-day.ts`) |
| 34 | A walk is suggested, never added by itself (2026-12-24, #594) | A watch notices every stroll, and all of them would fill the log; dropping them hid real cardio. Home asks about one at a time, for a week. The answer is kept in `activities` with the walk's time, so that no second phone and no walk saved anew asks again, and an app from before keeps it. The calories are the watch's own, above rest where its records say what rest costs, and missing where they don't cover the walk. A walk tires no muscle and leaves the food target alone (docs/design/WALKS.md) |
| 35 | Home's first card is about today (2026-12-24, #601) | It shows today's workout, a rest or what is done, and one small line with what comes next: the next day set by hand, else the next one in the loop. The loop's order and round are on Lift, one tap away. A day has one session of a loop: once one is trained the card says done and the next one is "next up", while Lift's + and the start picker offer it as before. With fixed weekdays the card is the same, with the week's days under it, because they are tapped to change a day (`src/packages/core/next-up.ts`). A loop has no week to count down, so beside "Today" it says what is done this week and what is picked for later in it, never what is "left", and the week card and the widget say only what is done (#620, `src/packages/core/week-left.ts`). The home-screen widget gives the same answer. While a loop runs, fixed weekdays saved from before it do not name its routines anywhere (#606): they stay saved, and count again once the loop is off |
| 36 | Heart rate zones are ForkLift's own, and lifting is counted apart (2026-12-24, #603) | Health Connect has readings and no zones. Three: moderate, vigorous and peak, by heart rate reserve or typed in; what lies under them has no name and no minutes, because it is most of every day. Lifting, other activities and the rest of the day are never one total, since lifting raises the heart rate more than the same effort in cardio does. No goal and no opinion. The server counts when asked, month by month, still without a summary table (21). Only the owner's session reads it, and no assistant gets the zones: it has the samples. docs/HEALTH_DATA.md |
| 37 | A day is fine unless you say otherwise (2026-12-26, #631) | Four questions a day were four too many, and a middle answer said nothing. Now it is one tap, *All good*, or what is wrong: tired, sore (and where), stressed or a headache. Sleep comes from the watch, which can be wrong both ways, so *Slept badly* and *Slept well* win over it, also when its hours arrive later, and the hours are kept beside them. A day without an answer counts as fine and nothing is saved for it, so that "said fine" and "said nothing" stay apart; only from the first day with this version and the check-in on, which the profile notes (`dailyFormOn`). Hours that arrive after the answer are a record of their own (`nightHours`), so that no phone writes a day again that was answered on another device since. Storage stayed 1 to 5, so nothing was migrated and an older app goes on syncing. Stats compares the days with something wrong with all others. Sore still moves the recovery estimate, a fine day no longer does, and good days no longer hold back a deload that falling numbers ask for. It still records and doesn't comment (30) |
| 38 | In a loop, food counts a day as a training day when it is planned or trained (2026-12-27, #611) | Food read the weekdays by itself and knew no loop, so days from before the loop got the training-day targets. Now the core says which days are training days (`src/packages/core/training-days.ts`), and food has no rule of its own. A loop has no fixed days: one set by hand counts, and so does the weekday of a routine outside the loop; any other day is a rest day until a workout is logged on it, today too, whatever comes next. To count today beforehand would give the extra on every day somebody only might train. What rest days give back goes by *Workouts per week* in Settings, else the food setup's answer, else three. A loop leaves no trace of when it ran, so the server notes from which day its rule held, and what the weekdays said before it (`loopWeeks` in the food settings): the days gone by keep the targets they had when a loop starts or stops. Fixed weekdays and a coach's week count as before |
