# openGym MCP server

A [Model Context Protocol](https://modelcontextprotocol.io) bridge that lets an external LLM
application (Claude Desktop, Cursor, Cline, Continue, etc.) read your openGym profile —
routines, workouts, body-weight log, estimated 1RMs, and muscle balance — from your self-hosted
openGym server, and log a workout you describe to it.

It runs locally as a stdio process spawned by the LLM client and adds no new container (an
optional container serves the same tools over HTTPS: [docs/MCP_REMOTE.md](../docs/MCP_REMOTE.md)).
Every tool reads and writes through your server's API with a scoped API token (`ogt_…`): the
server keeps the profile as records in its database, so there is no data folder to read. The
token decides what it sees and which tools are listed ([The token](#the-token)).

The numbers it answers with are computed by the **same pure functions the React UI uses**
(`frontend/src/lib/*.js`) — `estimate1RM`, `loadOfWorkouts`, `effectiveRoutine`, etc. — so a
"what's my bench 1RM?" answer matches the Stats screen exactly.

> Phase 1 of a multi-phase plan, plus the first write tool. See **Roadmap** below.

## Quick start

### 1. Install

```bash
pnpm install   # from the repo root
```

The server is TypeScript that Node runs as it is, so it needs Node 26 (the repo's `.nvmrc`).

### 2. Make an API token

In the app: **Settings → Integrations → API tokens**. Tick the categories the assistant may see,
and "Change directly" for those it may change ([docs/API_TOKENS.md](../docs/API_TOKENS.md)).

### 3. Register with your LLM client

Add the server to your LLM client's MCP config. For Claude Desktop, edit
`claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`):

```jsonc
{
  "mcpServers": {
    "opengym": {
      "command": "node",
      "args": ["/absolute/path/to/openGym/mcp/src/index.ts"],
      "env": {
        "FORKLIFT_URL": "https://gym.example.com",
        "FORKLIFT_TOKEN": "ogt_…"
      }
    }
  }
}
```

The 0.1.0 names, `OPENGYM_URL`, `OPENGYM_TOKEN` and `OPENGYM_API_URL`, are still read
when the `FORKLIFT_` ones are not set.

For Cursor and other MCP-compatible clients, see the client's MCP docs — the same `command` +
`args` + `env` shape is what every stdio MCP server expects.

Restart the client; you should see the openGym tools appear with "serving profile \<name\>" on
the server's stderr.

## Tools

Nineteen read-only tools, and seven that write:

| Tool | What it answers |
|---|---|
| `list_routines` | What routines are saved in my profile? (names + exercise counts) |
| `get_routine` | What does the Push Day routine prescribe? (sets/reps/weight and rest per exercise) |
| `preview_session` | What will the app actually put on screen when I start this routine — after the progression policy and my history have overridden the plan? |
| `get_week_plan` | What's planned when: the next seven days with their routines and how each was decided (coach week, a pinned session, an override, the weekday plan), the current coach week when one is running, and the weekday table. |
| `list_workouts` | Recent sessions — newest first, with dates, sets done/planned, volume, duration, PRs. |
| `get_workout` | Full set-by-set breakdown of one session, by `workout_id` or by date. On a day with two sessions the date alone returns both ids to pick from rather than guessing at one. `form_videos` says how many sets were filmed; the videos themselves never leave the app. A set with a note of its own (set menu → Note) carries it as `sets[].note`. |
| `get_bodyweight` | Weigh-ins, one value per day (the profile's "Daily weigh-in value": morning, average or last), each day's readings with their times, the latest weight, the goal line, and deltas vs goal. |
| `estimate_1rm` | All-time best 1RM for an exercise + the trend, or a PR table across all exercises. |
| `get_measurements` | Body measurements from the Measurements screen, one entry per day with the day's note, each field's change over the window and its unit (stored cm, kg, %, mmHg, bpm). Pick fields by key or name. |
| `muscle_balance` | Which muscles I've trained this week/month/all-time, or between any two dates (`from`/`to`), ranked + which I've neglected. |
| `get_programme` | My programmes (routines as a block of weeks with %1RM / RPE targets), and which week of the running one I'm in. |
| `search_exercises` | Which exercise ids match "romanian deadlift" or "rear delt, dumbbell"? The library (built in plus your own) with body part, target and equipment, so a routine the assistant writes uses the exact exercise. |
| `get_food_day` | What did I eat on a day, meal by meal, with the totals, the drinks, the supplements and that day's targets? |
| `get_food_history` | How did I eat over a range? Each logged day beside its targets, and weekly averages (weeks only for a range over two months). |
| `get_nutrition_targets` | What are my targets now, and how have they changed? |
| `get_food_check_in` | What does the weekly check-in make of it: the energy I burn, how sure it is, and the targets it proposes. |
| `get_nutrients` | Which vitamins and minerals run low or high, from which foods, and for how much of my food that is known at all? |
| `search_foods` | Foods on my server with their portions, and my saved meals and recipes; without a query, what I logged lately. |
| `match_meal` | "2 eggs and 200 g skyr" as foods and amounts. It logs nothing. |
| `log_workout` | *Writes.* "I did dumbbell curls, 12 kg, 12/12/10" → a logged session in your history, on every device. Cardio too: "20 min treadmill at 3.5 mph, incline 7". Needs a token that may change Workouts: [The token](#the-token). |
| `create_routine` | *Writes.* "Squat 5 × 5 at 100 kg, plank 3 × 60 s, Tuesdays and Fridays" → a routine in your plan. Also a progression rule (`policy`, for the routine or one exercise), a rep range (`reps_min` to `reps`), supersets (the same `superset` label on neighbouring exercises) and the bands a band exercise starts with (`bands`, by your band names; a weight there is refused, since it would stop the bands from moving up). |
| `update_routine` | *Writes.* Rename, replace or append exercises, move to other weekdays; every slot keeps the settings you did not mention (its superset too). The same `policy`, `reps_min`, `superset` and `bands` as `create_routine`. `expected_revision` makes it all-or-nothing against what you saw. |
| `log_food` | *Writes.* "Two eggs, toast and a latte for breakfast" → entries in that meal, all or nothing: foods, recipes, saved meals, or a quick entry with the numbers you give. Needs Nutrition at Change directly. |
| `update_food_entry` | *Writes.* Another amount, meal or day for one entry. |
| `delete_food_entry` | *Writes.* Only with `confirm: true`; it answers what was deleted. |
| `delete_routine` | *Writes.* Only with `confirm: true` and the `expected_revision` from `get_routine`. |

The food tools need a token with **Nutrition** (off unless you tick it) and a server that has them. A
value a food does not state is left out, never 0, and a total that misses some is listed under
`incomplete`. The numbers are the app's own; nothing is worked out twice.

`log_food` is always two calls. The first saves nothing and answers the foods, amounts and totals with
a `save_key`; the second is the same call with that key, after you agree. A save that differs from its
preview is refused, and one sent twice logs once.

`get_routine` and `preview_session` answer two different questions, and confusing them is the
easiest way for a coach to give wrong advice. `get_routine` reports what the routine *stores*.
`preview_session` reports what the athlete will actually *see*: a routine holding "squat 3×8 @
60 kg" opens at 75 kg if the policy progressed or deloaded from that routine's last logged
session. The routine's own weight is the last fallback the session builder consults, not the
first; its reps hold unless a policy that moves reps moved them, or the profile starts planned
sessions from the last session (`starts_from`). Ask `preview_session` before naming a weight.

An exercise merged into another in the app (an exercise's details → Merge into…) reads as the one
it went into everywhere, also in a workout another device logged against it before it synced.

Each tool returns JSON the LLM can format as it likes; structured fields (sets, dates, levels)
are pre-formatted into human-readable labels in `src/labels.ts` so the LLM doesn't need to
re-interpret them.

## Logging workouts

`log_workout` lets you tell your LLM what you did instead of tapping it in:

> "Log today: dumbbell curls, 12 kg, three sets of 12 except the last was 10. Then planks, 3 × 60 s."

The LLM turns that into exercises and sets; the tool matches the exercises against your library,
builds the workout the way the app's Finish button does (PR badges, the next suggested weight,
warm-ups kept out of volume) and saves it through your openGym server, so every signed-in
device shows it within half a minute. Asking for the same thing twice logs it once.

Exercise names are matched the way a CSV import matches them. A common name resolves to the
library's default variant ("shoulder press" is the barbell one, "leg press" the 45° sled), and the
reply shows what it was matched to so the LLM can check with you. What it will not do is pick
between two entries: "ez barbell spider curl" is two in the library, and a name like that, or one that
matches nothing, comes back as a question with candidates. It only creates one of your own
exercises when you confirm the library has none.

It saves at most 20 workouts an hour (a forgotten week is fine, a client stuck in a loop is
not), and each save leaves one line on the MCP server's stderr with the workout's id, day and
the server revision it landed at. Workouts it logged have ids starting with `mw`.

### The token

Writes go through the api, which writes only what changed as records, so a phone's sync and
this write never overwrite each other. Things to know about the token:

- Your client's config file holds it in plain text; treat it like a password. It sees only the
  categories you ticked.
- `FORKLIFT_URL` has to be `https://` (plain `http://` only to `localhost`), so it never crosses a
  network in the clear.
- Revoke it in Settings → API tokens; **Sign out everywhere** ends it too. Either way the tools
  then say the token was not accepted: make a new one.
- Only an API token works: the server no longer hands the whole profile to a signed-in session,
  so a paired phone's token is refused.

### What it does not do (yet)

- Supersets and per-side sets. Log those in the app.
- Edit or delete a workout. Fix a mistake in the app's History.
- Complete a routine's session. A logged workout is freestyle: it counts in history, stats,
  1RM, PRs and the muscle map, and like any freestyle session it can inform a routine that has
  no history of its own, but it does not tick off a planned day or a coach week's session.

## Over HTTPS

The same tools at `https://<your host>/mcp`, for assistants that cannot start a local process, run
as an optional container: [docs/MCP_REMOTE.md](../docs/MCP_REMOTE.md).

## How it reuses the training logic

The MCP server imports the training helpers under `frontend/src/lib/` directly as Node ESM
and calls the same functions the React UI does (`history.ts`, `onerm.ts`, `muscles.js`,
`exercises.js`). The numbers it returns match what the Stats screen shows, because they are
the same code.

The one lib file that wasn't Node-safe was `i18n.js` (Vite's `import.meta.glob` at module
top level) — split into `i18n-core.js` (pure, Node-safe) + `i18n.js` (Vite/React bits,
re-exports from core). `exercises.js` got a one-line `import.meta.env || {}` guard. No new
dependencies landed in `frontend/`, no public exports changed.

## Design constraints honoured

- **One runtime dependency beyond the MCP SDK:** none. No database driver, no HTTP framework.
- **No new container.** stdio transport is spawned by the LLM client; nothing to add to
  `docker-compose.yml`.
- **No new auth.** Every call carries a scoped API token, which the api checks; no session
  secrets or keys ever cross it.
- **No telemetry.** It talks to your own openGym server and nothing else. The process exits when the LLM client disconnects.

## Tests

```bash
cd apps/gym/mcp && pnpm test
```

58 cases seeding state from `frontend/src/lib/demoSeed.ts` (the same deterministic fixture
the public demo runs on). Pins JSON shape and the user-facing edge cases: rest-day override,
missing routine, zero-workout history, no synced state, superset links, three 1RM formulas.
"Today" is pinned via `vi.useFakeTimers({ now: ..., toFake: ['Date'] })` so date-dependent
tools see consistent values regardless of when the suite runs. The pure lib functions have
their own 92 tests in `frontend/src/lib/*.test.js`.

`log_workout` has two more files: `write-tools.test.js` against a stand-in api (conflicts,
retries, a rejected token, dry runs, duplicates), and `log-workout.e2e.test.js` against the real
`api/server.ts` and a throwaway Postgres (Docker), which needs `pnpm install` at the repo root (it
skips without it on a laptop and fails under `CI`). The workout it builds is tested in
`frontend/src/lib/log-workout.test.js`.

## Roadmap

- **Done (Phase 1):** read-only stdio, 8 tools, direct `./data` access.
- **Done (Phase 1.5):** `preview_session` — the policy's next prescription, the opening set
  rows it produces, and which of plan / confirmed weight / history each number came from.
- **Phase 2:** read+write over stdio, in pieces (#116). Writes go through the api's token route
  with the revision they read; the api writes what changed as records.
  - **Done:** `log_workout`, and the routine tools.
  - Next: `add_bodyweight`, `edit_routine`, `assign_weekday`, `override_day`, log corrections.
- **Phase 3:** Streamable HTTP transport, opt-in 4th container in `docker-compose.yml`. Same
  tool implementations, second transport — the MCP SDK supports both behind one tool registration.

## License

AGPL-3.0-or-later, same as openGym.
