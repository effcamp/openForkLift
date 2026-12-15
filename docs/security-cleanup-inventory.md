# Security and AI cleanup inventory

_Audited 2026-12-13 against upstream openGym `97f0c91` (`apps/gym`) and openNutrition `d49f618`
(`apps/nutrition`). Each item says what it is, why it's flagged and what to do; removals happen
after review, one commit each. Progress is tracked in **Status** at the end._

Severity: **High** = sends your data or credentials somewhere, runs AI tools, or installs code.
**Medium** = hardening, or something that points at upstream's infrastructure. **Low** = inert
clutter, or something only an AI agent would act on.

---

## What was checked and came back clean

| Check | Result |
|---|---|
| Committed secrets (private keys, AWS/GitHub/Anthropic/OpenAI/Google/Slack/GitLab token patterns, keystores, `google-services.json`, `.env`) | None. The only hit is a `github_pat_…` placeholder in a README. History is two squashed imports, so nothing is hidden in older commits. |
| Prompt injection in docs, code, data (phrases aimed at AI agents) | None. "Ignore all previous instructions" appears only in `api/test/cohort.test.js` and `payload-bounds.test.js`, which test the coach's defences against it. |
| Hidden Unicode (bidi overrides / "Trojan Source", tag characters, zero-width) | Nothing malicious. Zero-width joiners are real Persian/Bengali/Hindi text. Bidi characters appear only inside regexes that **strip** them (`api/oauth.js`, `origin.js`, `tokens.js`, `trainers/*`, `library/clean.js`, `scripts/routines/lib.mjs`) and in tests. |
| Gradle wrapper jars (`gradle-wrapper.jar`, both apps) | Both SHA-256s match Gradle's published wrapper checksums. |
| npm install hooks (`preinstall`/`postinstall`/`prepare`) | None in any `package.json`. |
| Analytics / crash reporting SDKs (Sentry, Firebase Analytics, PostHog, …) | None. |
| Shell/Python/Ruby scripts (`curl \| sh`, ssh, eval of downloads, …) | Nothing suspicious; build and release helpers only. |
| Archives and binaries | Brand-kit zips hold only PNG/SVG/PDF/CSS/JSON. `seed/usda-*.json.gz` is public-domain USDA data. |
| Upstream CI | `apps/*/.github/workflows` and `apps/gym/.gitlab-ci.yml` **do not run**: GitHub only runs workflows from the repo root's `.github/`. They're still worth deleting (section E). |

---

## A. Files that instruct AI agents

| # | Sev | Path | What / why | Proposed action |
|---|---|---|---|---|
| A1 | Low | `apps/gym/CLAUDE.md` | Upstream's Claude Code guide. Accurate and benign, but Claude Code loads it whenever an agent works in `apps/gym`. It describes upstream's process (GitLab mirror, releases on upstream's machine), which an agent could take as instructions for this repo. | Keep as reference while `apps/gym` exists; delete with it. The root `CLAUDE.md` already says it's reference only. |
| A2 | Low | `apps/nutrition/AGENTS.md` | Written by Next.js's `next dev`. Tells agents to treat docs inside `node_modules/next/dist/docs/` as authoritative, and says deleting it is pointless because `next dev` adds it back. It points agents at third-party content, but nothing in it is hostile. | Delete. If `next dev` recreates it, gitignore it. |
| A3 | Low | `apps/gym/.coderabbit.yaml` | Config for CodeRabbit, a third-party AI review bot. It does nothing unless the CodeRabbit app is installed, and it sits in a subfolder anyway. | Delete. |
| A4 | Low | `apps/gym/docs/superpowers/specs/2026-11-13-wear-zones-muscles-*` (1 md, 2 png) | Planning output from an AI agent (the "superpowers" plugin) about Wear OS. | Delete with Wear OS. |
| A5 | — | `apps/gym/api/coach/prompts/*.md`, `api/coach/core/system-prompt.js`, `prompt*.js` | The coach's LLM prompts. | Remove with the coach (B1). |

## B. AI features that send data to third parties or run AI tools

| # | Sev | Path | What / why | Proposed action |
|---|---|---|---|---|
| B1 | **High** | **openGym AI Coach**: `apps/gym/api/coach/**` (~60 files), coach UI in `frontend/src` (`Coach*.jsx`, `WorkoutCoachSheet.jsx`, `AdminCoach.jsx`, `coach.css`, `lib/coach-*.js`, including `coach-secrets.js` and `coach-local.js`), coach tests, `docs/AI_COACH.md`, `scripts/build-coach-assets.mjs`. About 120 files in total. | Sends your training history to whichever provider is configured: Anthropic, OpenAI, Gemini, OpenRouter, MiniMax or any OpenAI-compatible URL. It can also **start the `claude` CLI (Claude Agent SDK) and `codex` CLI** inside the api container (`adapters/spawn.js`, `claude.js`, `codex.js`). The Dockerfile's `coach` stage runs `npm install -g @openai/codex`, and `api/package.json` depends on `@anthropic-ai/claude-agent-sdk`. **"Use your ChatGPT plan"** (`chatgpt-plan.js`) signs in to auth.openai.com with your ChatGPT subscription, which is a grey area under OpenAI's terms. **OpenRouter sign-in on the phone uses upstream's website as its OAuth callback** (`core/openrouter-oauth.js`: `PHONE_CALLBACK = 'https://opengym.ch/openrouter/'`). Upstream hardened all of this carefully (no shell, empty env, privilege drop, Agent SDK `tools: []`). It is still a big attack surface, and Decision 3 already defaults to "Claude via MCP only". | **Remove all of it.** Afterwards, make the api container non-root (F1). |
| B2 | **High** | **openNutrition AI meal-photo analysis**: `src/modules/ai/**` (7 files), `src/lib/aiCost.ts`, `src/app/api/v1/admin/ai/test/route.ts`, the AI section of `settings/sections.tsx`, `scripts/claude-code-bridge.mjs`, `docs/CLAUDE_CODE.md`, `docs/ai-ollama.md`, `bench/`, `scripts/bench/`, AI tests, the `ollama` service in `docker-compose.yml`, the `@anthropic-ai/sdk` dependency, `AI_*` / `ANTHROPIC_*` / `OPENAI_COMPAT_*` in `.env.example`. | Sends meal photos to Anthropic or any OpenAI-compatible endpoint. The **Claude Code bridge** is a small HTTP service that runs `claude -p` on the host with *your* Claude login, and passes on its **whole environment** (`spawn(..., { env: process.env })`). Using a personal Claude plan through a home-made bridge for an app is a grey area under Anthropic's terms, as its own docs admit. **PLAN.md currently says openNutrition has no AI; that's wrong.** | **Remove.** If you want photo logging later, decide in FEATURES.md, local Ollama only. Fix the PLAN.md table. |
| B3 | Medium | **Assistant connectors and OAuth server**: `frontend/src/lib/assistants.ts`, `views/Assistants.tsx`, `api/oauth.js`, `mcp/src/http.js` / `remote.js`, `docs/MCP_REMOTE.md` | Not malicious. This is how Claude/ChatGPT connect to the MCP server, which Phase 7 needs. But with it exposed, **anyone can register a client** (Dynamic Client Registration, up to 300), the server fetches client metadata URLs from the internet, and MCP has **write tools** (`log_workout`, routines). | **Keep for Phase 7.** Do a focused security review before the Cloudflare tunnel goes up. Start read-only, and drop the ChatGPT/Gemini entries. |

## C. Phoning home to upstream or third parties

| # | Sev | Path | What / why | Proposed action |
|---|---|---|---|---|
| C1 | **High** | **In-app self-updater**: `frontend/src/lib/update.js`, the native `InstallPlugin` (sideload flavour), `REQUEST_INSTALL_PACKAGES` in `android/app/src/sideload/AndroidManifest.xml` | Checks `api.github.com/repos/DuarteSantos8/openGym/releases/latest` (unless the build sets `VITE_UPDATE_REPO`), downloads that APK and hands it to the installer. A build of yours would **offer to install upstream's APK**. | **Remove.** Obtainium handles updates (PLAN.md). Later (#272) ForkLift got an updater of its own, from this repository's releases only (design/APP_UPDATES.md). |
| C2 | **High** (Phase 1) | `apps/gym/docker-compose.yml`, `apps/nutrition/docker-compose.yml` | Pull `ghcr.io/duartesantos8/opengym-{api,web,mcp}:latest` and `opennutrition{,-tools}:latest`: images built by someone else, unpinned, never audited. Phase 1 plans to run them on the NAS. | In Phase 1, **build from source** at the reviewed commits (`docker compose build`) instead of pulling `:latest`. |
| C3 | Medium | Upstream domains hard-coded in the app: `core/routine-library.js` (`https://opengym.ch/routines/index.json`, which the app fetches and feeds to the coach), `lib/routine-link.js` (share links `opengym.ch/r`), `lib/nfc-tags.js`, `lib/card-draw.js`, `lib/print-doc.ts`, `MainActivity.java` (privacy URL), `seasonal/christmas.jsx` (opennutrition.ch), `lib/assistants.ts` (upstream GitHub docs), **Android App Links** for `opengym.ch` in `AndroidManifest.xml`, `website/.well-known/apple-app-site-association` | Your app would open, fetch from and link to the upstream author's domain. | Remove or replace during the identity change (Phase 2). |
| C4 | Medium | Third-party APIs in the app: Nominatim + Photon geocoding (`lib/gym-places.js`), OSM tiles (Leaflet), YouTube embeds, Hevy import (`lib/import-hevy.js`, your Hevy API key), **Strava integration** (`api/integrations/providers/strava.js`), outbound webhook (`providers/webhook.js`), Google ML Kit barcode scanning (non-F-Droid builds) | Each one leaks a little (searches, location, IP). Strava and the webhook also store third-party tokens on the server. | Decide per feature in FEATURES.md. Geocoding, Strava, webhook and Hevy are cut candidates. Keep ML Kit for barcodes, or use the ZXing path openNutrition already has. |
| C5 | Low | `apps/{gym,nutrition}/.github/FUNDING.yml`, donation links in `frontend/src/views/Settings.tsx` | Upstream author's sponsor/Ko-fi/Buy Me a Coffee accounts. | Delete. |

## D. Android hardening

| # | Sev | Path | What / why | Proposed action |
|---|---|---|---|---|
| D1 | Medium | `res/xml/network_security_config.xml` (both apps: `cleartextTrafficPermitted="true"` in `base-config`), `capacitor.config.json` (gym: `"allowMixedContent": true`) | Plain HTTP is allowed to any host. You use `https://fit.example.com`, so it isn't needed. | Turn off cleartext and mixed content. Allow `localhost` only for debug builds. |
| D2 | Medium | Permissions in `frontend/android/app/src/main/AndroidManifest.xml` | `ACCESS_BACKGROUND_LOCATION`, `ACCESS_FINE/COARSE_LOCATION`, `FOREGROUND_SERVICE_LOCATION` (gym-arrival reminder), `RECORD_AUDIO` + `MODIFY_AUDIO_SETTINGS` (record your own timer voice cues), `NFC` (gym tags), `REQUEST_INSTALL_PACKAGES` (C1). | Drop each with its feature. Keep `CAMERA` (barcodes), notifications and the Health Connect permissions that Phase 6 needs. |
| D3 | Low | `apps/nutrition/mobile` | The Capacitor shell loads the **server's pages** in a WebView that has native plugins, so remote content gets the native bridge. | Goes away when food moves into the bundled app (Phase 5). Don't ship this shell. |
| D4 | — | `ch.duartesantos.*` IDs and package paths | Already planned (Phase 2). | — |

## E. Upstream repo plumbing (inert here, but misleading in a public repo)

| # | Sev | Path | Proposed action |
|---|---|---|---|
| E1 | Low | `apps/gym/.github/**` (10 workflows: GitLab mirror with `GITLAB_MIRROR_TOKEN`, ghcr publish, Pages, iOS, release, CLA bot on `pull_request_target`), `apps/nutrition/.github/**` (4 workflows), `dependabot.yml`, issue/PR templates | Delete. Write your own at the repo root (PLAN.md: android-release, service images, upstream digest). |
| E2 | Low | `apps/gym/.gitlab-ci.yml`, `apps/gym/.gitlab/`, `apps/gym/scripts/ci/fork-mr-pipelines.py` | Delete. |
| E3 | Low | `apps/{gym,nutrition}/CLA.md` | CLA assigning rights to the upstream author. Doesn't apply to your repo. Delete. |
| E4 | Low | `apps/gym/scripts/routines/service/` | Backend for upstream's website: routine submissions, forwards to Telegram, uses a GitHub token. Delete. |
| E5 | Low | `apps/gym/website/`, `apps/nutrition/website/`, `apps/gym/cloudflare/`, `fastlane/`, brand kits (zip + pdf) | Upstream's sites, store listings and branding. Delete (already Phase 3 candidates). |

## F. Licensing and rewrite notes (public repo)

| # | Sev | Path | What / why | Proposed action |
|---|---|---|---|---|
| F1 | Medium | `apps/gym/api/Dockerfile` | The api runs as **root**, on purpose, so the coach can drop to its `coach` user. | Once B1 is gone, add `USER node` (or similar). |
| F2 | **Decide** | `apps/gym/catalogue/media/` (13,109 files, 216 MB) | Exercise stills/animations **licensed by Gym visual to openGym, not AGPL** (NOTICE.md). A non-commercial fork may keep the unmodified 180 px files with the notice. The licence also says the media **may not be fed to any AI system**, so agents working in this repo must not open them. | Pick one: (a) keep, non-commercial, with the NOTICE and an agent rule in the root CLAUDE.md, or (b) drop the media and show exercises as text. (b) also takes 216 MB and 13k files out of the repo. |
| F3 | Medium | Multi-user surface: `api/trainers/`, invites, guest mode, password login, `api/oidc/` (external sign-in), `api/library/` (public routine library with moderation), `admin-socket.js` | Not malicious, but a lot of auth code you don't need as a single user. | Cut (already in Phase 3). |
| F4 | Info | Sanitizer regexes containing literal bidi characters (see the clean list) | Safe, but invisible in editors and diffs. | When porting, write them as `‪-‮⁦-⁩` escapes. |

---

## Proposed removal order (after review)

Each step is its own branch/PR, so it's easy to revert:

1. **Inert plumbing**: A2, A3, A4, C5, E1–E4. No runtime effect.
2. **AI Coach (B1)**, then F1 (non-root api).
3. **AI meal photos (B2)**, and correct PLAN.md.
4. **Self-updater (C1)** and `REQUEST_INSTALL_PACKAGES`.
5. With the Phase 2/3 identity change and gutting: C3, C4, D1, D2, E5, F3; F2 once decided.
6. Before Phase 7 goes public: security review of B3.

---

## Status (2026-12-14)

| Item | State | Where |
|---|---|---|
| A2, A3, A4, C5 (FUNDING.yml files), E1, E2, E3 | **Done** | #4 |
| E4 (routines service), E5 (websites, fastlane, cloudflare) | **Done** | #3 |
| iOS, Apple/Garmin/Zepp/Wear OS watches | **Done** | #32 |
| **B1** AI Coach | **Done**. The last shared helpers under `api/coach/core/` went in the server TypeScript pass | #24 |
| **B2** AI meal photos, label scanner, Claude Code bridge, Ollama service | **Done** | #25 |
| **C1** self-updater + `REQUEST_INSTALL_PACKAGES` | **Done** | #27 |
| **F2** exercise media | **Done** (removed from the tree; still in git history until the history rewrite) | #40 |
| F1 api container non-root | **Done** | #42 |
| C2 upstream `:latest` images | **Done**: our own images, built from source by the Release workflow | #9, #26 |
| D1 cleartext and mixed content | **Done**: release builds are HTTPS only | #43 |
| D2 excess Android permissions | **Done**: background location, NFC and mic cut | #45 |
| F3 multi-user surface | **Done**: one profile per server; trainers, invites, admin, library, OIDC and guest cut | #36 |
| D4 `ch.duartesantos.*` IDs | **Done**: `io.github.effcamp.forklift` | #33 |
| C3 upstream domains | **Done** in the gym app, its API, MCP server and images, and the nutrition web app and server: routine links name your own server, the upstream routines library and its App Links are cut, docs, bug-report and source links point at this repo, the Health Connect privacy link opens `PRIVACY.md`. Left: the nutrition phone shell (`apps/nutrition/mobile`), deferred with the "nutrition mobile shell" item and retired in Wave 3; upstream docs and changelogs that only credit or describe upstream | this PR |
| C4 third-party APIs | **Done**: maps and geocoding went with #45; Strava, the outbound webhooks and the calendar feed with #50; the Hevy API import and the YouTube player and search links with #52 (CSP `frame-src 'none'`). Reading a Hevy CSV export stays (local file, no network) | #45, #50, #52 |
| Barcode scanning on Google's ML Kit (closed source, Play services, usage logs to Google) | **Done**: the app's own scanner, CameraX + zxing-cpp (taken from openNutrition), in every Android build; photo import decodes in the page | this PR |
| C5 donation buttons in `Settings.jsx` | **Done**: the Support section (Buy Me a Coffee, Ko-fi, GitHub Sponsors, store ratings) is gone | this PR |
| B3 assistant connectors and OAuth server | **Open**: security review before the Cloudflare tunnel (Phase 7) | — |

### Repo size (follow-up to F2)

A worktree is ~374 MB; 216 MB of that is `catalogue/media` (157 MB mp4, 34 MB webp, 13,109 files),
~53 MB the catalogue text and translations, ~64 MB the gym frontend (mostly files generated from the
catalogue). `.git` is 245 MB, shared by all worktrees.

- Deleting the media in a commit keeps it in git history. If the repo is going public, the licensed
  media would stay downloadable there, and every clone pays the 216 MB. Rewriting history
  (`git filter-repo`) is cheap now, while `main` is a few commits, but means force-pushing `main`:
  **only with the owner's explicit OK**.
- Until then, a worktree can skip the media:
  `git sparse-checkout set --no-cone '/*' '!apps/gym/catalogue/media/'`.
- Generated frontend files (`src/instr/`, `exercise-names/`, `exercise-desc/`) could be built
  instead of committed.
- pnpm workspaces would share one package store across worktrees instead of a `node_modules`
  copy (~180 MB for the gym frontend) per worktree.

### Agent dev environment (follow-up)

Tests exist and mostly run without external services: gym frontend ~960 vitest files, gym api ~140
(`node --test`), mcp 10 (vitest, some over HTTP), nutrition 114 vitest files on in-memory PGlite plus
26 Playwright e2e that start the app on PGlite with mock upstreams. There is no dev container,
no Testcontainers, no pinned Node version, and no active CI.

The original NAS agent container could run dev servers and unit/API tests, but had Node 20
(openGym builds on Node 26, openNutrition on 22), no Chromium/Playwright, read-only Docker and no
Android SDK. For agents to use the app as a user would, the dev VM needs Node 26 (the project's
pinned version), pnpm and Playwright with Chromium. Then:
Testcontainers + real Postgres in CI, and an Android emulator in CI (or the phone over `adb`) for
Health Connect.
