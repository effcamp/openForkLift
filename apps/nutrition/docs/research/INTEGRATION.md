# openGym ⇄ openNutrition: how they should work together

## 0. Where we are

- openNutrition redeems an openGym pairing code (`POST /api/pair/redeem`) and keeps the resulting token in
  `opengym_links`. It reads `GET /api/me` and `GET /api/data` and copies body weight, goal weight
  (`targetW`), finished workouts (date, name, minutes, sets, PRs) and the week plan.
- openGym does not know openNutrition exists.
- openNutrition has its own scoped tokens (`summary:read`) and a `opennutrition.summary.v1` endpoint that
  nobody consumes yet.
- openGym already writes workouts and weigh-ins to Apple Health and Health Connect (`lib/health-sync.js`,
  `lib/health-connect.js`, branch `watch`), and the iPhone app reads heart rate and weight for the Watch.

**Problem found on the way (B9 in CURRENT-STATE):** the pairing token is a full openGym session. It can
`PUT /api/data`. openNutrition never does, but its database now holds a key that can rewrite someone's whole
training history. The first integration step has to be a read-only scope in openGym.

## 1. What should flow, and in which direction

| Data | Direction | Worth it? | Notes |
| --- | --- | --- | --- |
| Body weight | one owner, the other reads | **yes** | Owner = openGym by default (it already writes to Health and has the bigger install base). openNutrition shows and can *forward* new weigh-ins to openGym (scope `weight:write`). No two-way merge of the same field. |
| Goal weight | openGym → openNutrition | yes (exists) | Keep. |
| Planned training / rest days | openGym → openNutrition | **yes** | Drives training-day targets (same weekly total, more carbs on training days). |
| Finished workouts (duration, sets, volume, muscles, watch kcal) | openGym → openNutrition | yes | Display + post-workout protein nudge + context for the expenditure check-in. **Not** added to the calorie target ("eating back" exercise double counts when the adaptive TDEE already includes training). |
| Calories + protein today | openNutrition → openGym | **yes** | A small "Fuel" line on openGym's home and on the workout summary. Biggest visible win for openGym users. |
| Protein since last workout | openNutrition → openGym | nice | Shown on the finish screen ("23 g since you trained. A shake would do it."). |
| Supplements (creatine taken today) | openNutrition → openGym | maybe | A tiny tick on openGym home. Low effort once the today endpoint exists. |
| Apple Watch / Health Connect active energy | Health → openNutrition | later | Only for display and for the check-in explanation. Never as "earned calories". |
| Food data in the openGym coach (MCP) | openNutrition → openGym coach | later | The coach could answer "am I eating enough protein for this block?". Needs the same read scope. |

## 2. Architecture options

| Option | Pros | Cons | Verdict |
| --- | --- | --- | --- |
| **A. Two servers + pairing (today)** | Each app fully alone, self-hostable separately, already works, no shared failure. | Two accounts, two logins, token handling, both servers must reach each other (VPN/LAN). Local-only openGym users are left out. | **Keep as the base**, fix the scope. |
| **B. Shared account / passkeys on one domain** | One passkey for both if the operator sets the WebAuthn RP ID to the shared parent domain (e.g. `example.org` for `gym.` and `food.`). No identity server needed. | Only works when both run under one registrable domain. Still two user tables; linking still needs consent. Risk: a bug in one app's login affects the other's passkeys only if they share the RP ID, not the DB. | **Optional extra** (document it, do not depend on it). |
| C. OIDC with an operator-run IdP (Authelia, Authentik, ...) | Standard, one sign-in. | Heavy for a hobby self-hoster; openGym users do not run an IdP. | Support later as an *option* (openGym already has an OIDC MR in the queue). |
| **D. Shared core package** (CSS kit, i18n helpers, sync protocol, passkey helpers, Capacitor shell bits) | Stops copy-paste drift (charts, SwipeRow, stepper were already copied 1:1). Same look by construction. | Two stacks (openGym: React+Vite+plain JS, Node `http`; openNutrition: Next+TS). Only framework-free pieces share well: CSS tokens, i18n format, sync protocol types, pure maths. | **Yes, but small**: `@opengym/kit` = CSS + icons + pure TS helpers. No shared React components until both use the same build. |
| E. One app, two modules | Single install, single login, easy cross-features, native app store presence once. | openGym is large and released every 2 weeks; nutrition would slow it and bloat its bundle; contributors and CLA scope mix; AGPL repo gets big. Postgres vs openGym's JSON-file storage clash. | **No** (for now). Revisit only if most users install both. |
| **F. Apple Health / Health Connect as a neutral bridge** | No server at all. Works for local-only openGym users. Both apps already speak (or will speak) Health. Users own the data. | Native only (no PWA access to HealthKit). Data types are fixed (dietary energy, protein, carbs, fat, water, body mass, workouts, active energy). No "plan" or "routine" types. Latency is whatever the OS gives. | **Yes, for the native apps.** It is the only path for local-only users. |
| G. Deep links (`forklift://`, `opennutrition://`, plus https universal links) | Cheap, private, no data exchange. Good for "log post-workout protein" and "open my training day". | Navigation only. | **Yes**, trivial once openNutrition ships a Capacitor shell. |
| H. App Groups / shared container (iOS) | Instant local data sharing, widgets for both. | Same Apple team, both native, iOS only, tight coupling, review questions. | **Later and only for widgets.** Health covers the data part. |

## 3. Recommendation

**Two apps, loosely coupled, with three bridges in this order:**

1. **Scoped server link** (A, fixed): explicit read scopes, versioned JSON contracts, pull with ETags, no
   shared database, no shared cookies.
2. **Health bridge** (F) for native builds: openGym writes workouts + weight (done), openNutrition writes
   nutrition and water and reads weight, workouts and active energy. This covers users without servers.
3. **Deep links** (G) for the hand-offs that matter (post-workout protein, "what is today's plan").

Plus a **small shared kit** (D) so they keep looking like siblings, and passkeys with a configurable RP ID
(B) as a convenience for people who host both on one domain.

Why not one app: the constraint "both must stay fully usable alone, self-hostable and privacy-first" is met
best by two apps that each work with nothing else running. The link is a bonus that degrades to nothing.

## 4. Phased plan

### Phase 1: safe link (≈ 4 days, needs a small openGym change)

**openGym**

- `POST /api/pair/create` gains `{ purpose: "app-link", scopes: [...] }`. The code shows which app and
  which scopes in the UI ("openNutrition wants to read your weight, workouts and plan").
- `POST /api/pair/redeem` with `{ code, client: "opennutrition", scopes }` returns
  `{ token, scopes, expiresAt }`. Token stored hashed in openGym like device links; revocable in
  Settings → Connected apps; refused by `PUT /api/data`, admin and account routes.
- New read endpoints (versioned so openGym's internal state can change freely):

```http
GET /api/v1/link/training?from=2026-10-01&to=2026-10-31        scope: training:read
200 { "schema": "opengym.training.v1",
      "units": { "weight": "kg" },
      "days": [
        { "date": "2026-10-14", "planned": { "kind": "routine", "name": "Legs" },
          "workouts": [ { "id": "w_9f2", "start": "2026-10-14T17:05:00Z", "minutes": 62,
                          "sets": 21, "volumeKg": 9120, "muscles": { "quads": 9, "glutes": 6 },
                          "prs": 1, "activeKcal": 410, "kcalSource": "apple-watch" } ] },
        { "date": "2026-10-15", "planned": { "kind": "rest" }, "workouts": [] } ] }
ETag: "rev-1842"      (304 on If-None-Match)

GET /api/v1/link/bodyweight?since=2026-09-01                    scope: weight:read
200 { "schema": "opengym.bodyweight.v1", "goalKg": 80,
      "items": [ { "date": "2026-10-15", "kg": 82.4, "updatedAt": "2026-10-15T06:10:00Z" } ],
      "deleted": [ "2026-10-02" ] }

PUT /api/v1/link/bodyweight/2026-10-15  { "kg": 82.4 }          scope: weight:write
200 { "date": "2026-10-15", "kg": 82.4, "rev": 1843 }
```

- Server merges weight writes into `state.bodyweight` with the normal `_rev` bump, so phones pull it like
  any other change.

**openNutrition**

- Store the granted `scopes`, and keep the token (which it has to send) encrypted at rest with a server key
  (`app_config.link_key`), not in plain text as today.
- Replace `/api/data` scraping with the two endpoints; keep the old path as a fallback for older openGym
  servers (detect by `GET /api/config` version).
- Weight owner setting: "Weigh-ins live in openGym" (default when linked) or "in openNutrition". When owner
  is openGym, the weight sheet here writes through `PUT .../bodyweight/{date}` (with outbox when offline).

**Conflict rules**

- One owner per field. The non-owner never writes it locally while linked.
- Weight: last write per date wins, by `updatedAt`; deletes travel as `deleted` dates.
- Plan and workouts: read-only copies, replaced on each sync.
- Unlink: user chooses "keep a copy" or "remove imported data" (exists today for weight).

### Phase 2: openGym shows nutrition (≈ 3 days, mostly openGym UI)

**openNutrition**

```http
GET /api/v1/integration/today?date=2026-10-15             scope: nutrition:read
200 { "schema": "opennutrition.today.v1", "date": "2026-10-15",
      "energy":  { "eaten": 1840, "target": 2600, "unit": "kcal" },
      "protein": { "eaten": 120,  "target": 170 },
      "carbohydrate": { "eaten": 210, "target": 300 }, "fat": { "eaten": 61, "target": 80 },
      "complete": true, "lastEntryAt": "2026-10-15T12:40:00Z",
      "proteinSince": { "at": "2026-10-15T17:05:00Z", "grams": 23 },
      "supplements": { "due": 2, "taken": 1 },
      "openUrl": "https://food.example.org/?d=2026-10-15" }
```

`GET /api/v1/integration/summary` (exists) stays for ranges. Link creation mirrors Phase 1: openGym shows
"Connect openNutrition", the user creates a code in openNutrition (Settings → Your data → Connected apps),
openGym redeems it for a `nutrition:read` token.

**openGym UI touchpoints**

- Home: one line under the day header, "Fuel 1,840 / 2,600 kcal · Protein 120 / 170 g", tap opens openNutrition.
- Workout finished sheet: "Protein since training: 23 g" + button "Log a shake" (deep link or URL).
- Coach/MCP: new tool `get_nutrition_summary` behind the same scope (optional).
- Settings → Connected apps: status, last sync, scopes, Disconnect.

### Phase 3: training-day targets and the check-in (≈ 6 days, openNutrition only)

- Targets get weekday/training-day variants (see DB-CHANGES): weekly budget stays the same, carbs shift.
  Default split: training day ×1.10 energy (all of it carbs), rest day lower so the week adds up.
- Today shows a pill: "Leg day. 250 kcal more, mostly carbs." / "Rest day. Easy on the pasta."
- Post-workout nudge (push): when a workout finished in openGym and less than 20 g protein were logged
  within 2 h. Off by default.
- Adaptive expenditure check-in (COMPETITORS §5) uses intake + trend weight; workouts appear in the
  "why it changed" explanation only.

### Phase 4: native and serverless (≈ 8 to 12 days)

- Capacitor shell for openNutrition (reuse openGym's setup: Capacitor 8, signing, finish-ipa, Play flavours).
- Health writes: dietary energy, protein, carbs, fat, fibre, water, per meal entry with stable IDs (update and
  delete supported, like openGym's `writtenIds/goneIds`). Health reads: body mass, workouts, active energy.
- Deep links: `opennutrition://track?meal=post_workout&focus=protein`, `opennutrition://day/2026-10-15`;
  `forklift://today`, `forklift://workout/{id}`. Universal links on each instance domain.
- **Local-only mode** (big one): PGlite already runs the whole schema in WASM. The service modules take
  `(db, user, input)` and are pure enough to run in the client against an IndexedDB PGlite. A
  "no server" build would let local-only openGym users use openNutrition too, with Health as the bridge.
  Spike first (1 to 2 days) to check bundle size (PGlite ≈ 3 MB) and the food catalogue size on device.

### Phase 5: shared kit (ongoing, ≈ 3 days to start)

`@opengym/kit` in the openGym monorepo (or its own small repo): `tokens.css` (colours, radii, the
card/sect/lrow/btn/chip/seg/sheet/tabbar classes), the icon set, i18n format helpers, the sync-merge types
and the charts maths. Published as an npm package or vendored by tag. openNutrition imports CSS and pure TS;
openGym keeps its JS and imports the same CSS.

## 5. Privacy and safety rules for every bridge

- Consent per scope, visible and revocable on both sides, with "last used" time.
- Least data: no food names cross to openGym, no routine contents cross to openNutrition (name + kind only).
- Tokens hashed on the issuing side, encrypted at rest on the holding side, rotated on use after half life.
- Rate limited, audit-logged (openGym already has an audit log).
- Everything optional: if the other app is down, the UI shows the last copy with its age, never an error wall.

## 6. Decisions for the owner

1. OK to add a scoped app-link token to openGym (small server change, fixes B9)? Which release?
2. Who owns body weight by default when linked: openGym (recommended) or the user picks at link time?
3. Should openGym's home show nutrition at all (Phase 2), or only the workout summary sheet?
4. Native openNutrition (Phase 4) before or after the openGym Watch app ships?
5. Local-only openNutrition via PGlite: worth a 2-day spike?
