# How ForkLift fits together

A map of the code for people about to change it. To run a server, read
[SELF_HOSTING.md](SELF_HOSTING.md).

```mermaid
flowchart LR
  subgraph Phone
    A["Android app<br/>src/apps/android + client"]
    HC[(Health Connect)]
  end
  B["Browser<br/>src/apps/client"]
  AI["AI assistant"]
  subgraph Server["Server (deploy/docker-compose.yml)"]
    W["web: nginx<br/>the app, and the gateway"]
    API["api: node:http<br/>src/services/api"]
    M["mcp (optional)<br/>src/services/mcp"]
    PG[(Postgres)]
    D[("./data<br/>uploads, secret, audit log")]
  end
  A <--> HC
  A -- "HTTPS, device token" --> W
  B -- "HTTPS, cookie" --> W
  AI -- "/mcp, scoped token" --> W
  W -- /api --> API
  W -- /mcp --> M
  M -- "the token it was given" --> API
  API --> PG
  API --> D
```

One React app runs in the browser and, inside a Capacitor shell, on Android. It works offline: the
device holds everything the profile owns and syncs when it can reach the server. The server is one API
on plain `node:http` with one Postgres.

## The code

| Folder | What it is | May import |
|---|---|---|
| `src/apps/client` | The app (React, Vite). `App.tsx` routes to `views/`, `sheets/` holds the bottom sheets, one file each (`sheets.tsx` lists them for the rest of the app), `components/` the shared UI, `store/` the state, `lib/` what talks to the device or the server | `core`, `contract`, types of the API |
| `src/apps/android` | The Capacitor shell and the native plugins (rest alarm, Health Connect, scanner, widgets) | the client's build |
| `src/services/api` | Sign-in, sync, tokens, media and notifications, and the `food.*` procedures | every package |
| `src/services/mcp` | The MCP server for AI assistants, over stdio or HTTPS | `core` |
| `src/packages/core` | The training rules as pure functions: progression, 1RM, recovery, merging, the exercise library | nothing |
| `src/packages/contract` | What the app and the API agree on: the food inputs (Zod) and answer types, the food rules both run (barcodes, first targets), what a token can be given | Zod |
| `src/packages/env` | Reads and checks a service's settings when it starts (docs/ENV.md), and food's list of them | Zod |
| `src/packages/food` | The food backend, bundled into the API | `contract`, `env` |
| `src/packages/db` | The Drizzle schema, migrations and record storage of the profile | Drizzle |
| `src/packages/test-postgres` | A throwaway Postgres for tests | Testcontainers |
| `src/packages/theme` | The colours: a palette, the roles the UI uses, the dark and light themes, and the generator of the CSS, Android colours and manifest | nothing |

`scripts/layout.test.mjs` fails when an import goes the wrong way. Packages never import an app or a
service, and `core` needs neither a browser nor Node, so the app, the API and the MCP server give the
same answer from the same function.

## State in the app

- `store/useStore.ts` holds everything the profile owns (`S`): routines, workouts, weigh-ins, settings.
  It is kept in `localStorage`, mirrored to a file on the phone (a WebView's storage can be evicted), and
  synced when signed in. Its parts are in `store/profile/`, one file per job
  ([design/SYNC.md](design/SYNC.md#where-the-code-is) has the map). `store/useUI.ts` is what should not survive a reload.
- Screens read gym records with the hooks of `store/gym-records.ts`: TanStack Query over the store,
  which stays the truth and works offline.
- What the server answers (food, tokens, settings of the server) is read with TanStack Query through the
  typed tRPC client (`lib/trpc.ts`, `lib/query.ts`). Food keeps only the diary writes that still wait for
  a connection (`store/useFood.ts`).

## Sync

The server keeps the profile as records in Postgres, one per workout, routine, setting and so on. A
device sends the records it changed (`sync.push`), each made on the version it last saw, and pulls every
record written since its cursor (`sync.pull`). A change made on an older version wins only when it was
made after the record's last edit. `sync.exchange`, which does both in one call and will take their place (#502), is on the server
and in no app yet. `lib/record-sync.ts` is the app's side (what to send),
`lib/sync-transport.ts` its two calls, `src/packages/db` the server's. The API's reminders, the API
tokens and the MCP server read and write the same records.

Health Connect's records are not part of that. With its switch on, the phone sends them one way, to
`health.records` (`lib/health-upload.ts`, `health.upload`). Scoped tokens and the MCP server read them, when the
owner allows it, with `tokenHealth.*` and the export: [HEALTH_DATA.md](HEALTH_DATA.md).

## The API

What the app and the MCP server call are tRPC procedures at `/api/trpc`: `trpc/router.ts` lists them,
`trpc/schemas.ts` holds their Zod inputs with every field described, and food's are in
`src/packages/contract/food`. Each calls one operation in `server.ts` (`ops`). A refused call answers
with its status and message, its code in `error.data.appCode` and any other fields in `error.data.extra`.

The few REST routes (sign-in, the password, the assistants' OAuth, photos and videos, the food export,
the health check, Android's nudge check) are the `routes` object of `server.ts`, described in
`openapi.yaml`; `test/openapi-routes.test.js` keeps the two in step.

**Sign-in.** One owner, one password (argon2id). A browser gets a session cookie, a phone a device
token, a program a [scoped token](API_TOKENS.md). All are rows in Postgres stored as hashes, and
changing the password ends every other session.

## Rules both sides use

A rule the app and the server both follow (the week's queue, the missed-day nudge, the check-in
reminder, days and zones) is in `src/packages/core`, and both import it. `src/services/api/reminders.ts`
hands it the profile as the records hold it, in the user's zone.

Each equipment profile carries its gym's plates, dumbbells, bars and stacks as ordinary fields, and the
top-level fields of the same names stay the active gym's copy. `src/apps/client/lib/gym-inventory.ts`
keeps the two in step.

## Food rules

- Each nutrient has one code and one unit (energy in kcal, macros in g, minerals in mg). Sources are
  converted at import; the app converts only to show.
- **A missing value is unknown, 0 is a measured zero.** A sum with an unknown part is `partial`, shown
  as "≥". Nothing is filled in.
- A diary entry keeps the nutrients it was logged with and a copy of the food, so a later change to the
  catalogue never rewrites history.
- g and ml convert only with a known density.
- A supplement says what its amount means: the nutrient itself, a chemical form, or another ingredient.
  A form becomes an elemental amount only for exactly defined compounds
  (`src/packages/food/modules/supplements/compounds.ts`).
- A food day is the calendar day where the person is, from midnight, decided on the device. A screen left
  open moves to the new day by itself (`src/apps/client/lib/today.ts`).
- Workout-day, missed-day and check-in reminders are queued on the phone as moments (`lib/mobile.ts`
  `syncReminder`), each with the day and wall-clock time it is meant for. When the phone changes zone,
  `ReminderZone.java` moves them to that time on the new clock without the app being opened.
- Supplement and meal reminders ring on the phone (`lib/food-reminders.ts`). Their settings are in the
  synced profile (`S.foodReminders`, `lib/food-reminder-settings.ts`), so every phone shares them; what
  Android allows (notifications, ringing on the minute) is each phone's own. Which doses and meals are
  due is decided in `src/packages/core/food-reminders.ts`. The app hands the next two weeks of reminders to the Android
  shell (`FoodReminders.java`), which rings them one alarm at a time: on the minute if Android lets the app
  set exact alarms, else about ten minutes late at most, or up to an hour while the phone sleeps. Before it rings, it asks the
  server whether the dose was taken or the meal logged. A *Take* or *Log it* tap calls the same
  procedure the app would, with a retry key; a tap made offline is queued until the phone is online.
- A supplement's reminder can be snoozed for the lengths that supplement offers (15, 30 and 60 minutes
  unless it says otherwise, none for no snooze). Android shows three buttons, and a phone 360 dp wide cuts one
  after about ten letters, so they are single words: the action, *Snooze* (the shortest length) and, when there
  are other lengths, *More*, which asks for how long and shows those. They are kept with the supplement on the server
  (`snooze` in `user_supplements`). A pending snooze is only on the phone that was tapped: a moment in
  time, kept through a reboot, an update and a change of zone, and rung after the same question to the
  server. A dose snoozed past midnight still counts on the day it was due.
- A meal's reminder has the same buttons, always with 15, 30 and 60 minutes: *Log it* first when the meal
  plan has something for it, else *Snooze* and *More*, whose free third button, *Settings*, opens the
  reminder times. A snooze stays the reminder of its own meal and day, past the next meal or midnight. The
  times are set in Settings, Food, beside the meals; Settings, Reminders leads there.

## Images and releases

`deploy/docker/` builds three images from the repo root: the API, the web image (the app and the
gateway) and the MCP server. The *Release* workflow tests, builds and publishes them with the signed
APK: [RELEASES.md](RELEASES.md).
