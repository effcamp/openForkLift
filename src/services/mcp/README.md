# ForkLift MCP server

A [Model Context Protocol](https://modelcontextprotocol.io) server that lets an AI assistant read your
training and food from your ForkLift server, and log what you tell it.

It runs two ways with the same tools: **as a local process** that the assistant starts (stdio, below),
or **over HTTPS** at `https://<your host>/mcp` as an optional container
([docs/MCP_REMOTE.md](../../../docs/MCP_REMOTE.md)), for assistants that cannot start one.

Every tool goes through your server's API with a scoped token (`ogt_…`), which decides what it sees and
which tools are listed ([The token](#the-token)). The numbers come from `src/packages/core`, the same
functions the app uses, so a "what's my bench 1RM?" here matches the Stats screen.

## Set up as a local process

1. **Install.** From a checkout of this repo, with Node 26: `pnpm install` in the root.
2. **Make a token.** In the app: **Settings → Integrations → API tokens**. Tick what the assistant may
   see, and "Change directly" for what it may change ([docs/API_TOKENS.md](../../../docs/API_TOKENS.md)).
3. **Register it** with your assistant. For Claude Desktop, in `claude_desktop_config.json`:

```jsonc
{
  "mcpServers": {
    "forklift": {
      "command": "node",
      "args": ["/absolute/path/to/openForkLift/src/services/mcp/index.ts"],
      "env": {
        "FORKLIFT_URL": "https://gym.example.com",
        "FORKLIFT_TOKEN": "ogt_…"
      }
    }
  }
}
```

Other assistants take the same `command`, `args` and `env`. Restart it, and the tools appear.

## Tools

Twenty-nine read-only tools, and fifteen that write:

| Tool | What it answers |
|---|---|
| `list_routines` | What routines are saved in my profile? (names + exercise counts) |
| `get_routine` | What does the Push Day routine prescribe? (sets/reps/weight and rest per exercise) |
| `preview_session` | What will the app actually put on screen when I start this routine — after the progression policy and my history have overridden the plan? |
| `get_week_plan` | What's planned when: the next seven days with their routines and how each was decided (coach week, a pinned session, an override, the weekday plan; `open` is a day of a loop that nothing is set for), the current coach week when one is running, and the weekday table. |
| `list_workouts` | Recent sessions — newest first, with dates, sets done/planned, volume, duration, PRs. |
| `get_workout` | Full set-by-set breakdown of one session, by `workout_id` or by date. On a day with two sessions the date alone returns both ids to pick from rather than guessing at one. `form_videos` says how many sets were filmed; the videos themselves never leave the app. A set with a note of its own (set menu → Note) carries it as `sets[].note`. |
| `get_bodyweight` | Weigh-ins, one value per day (the profile's "Daily weigh-in value": morning, average or last), each day's readings with their times, the latest weight, the goal line, and deltas vs goal. The latest 120 days of the range at once. |
| `estimate_1rm` | All-time best 1RM for an exercise + the trend, or a PR table across all exercises. |
| `get_measurements` | Body measurements from the Measurements screen, one entry per day with the day's note, each field's difference over the window, whether that is more than the measuring error, and its unit (stored cm, kg, %, mmHg, bpm). Pick fields by key or name. What the scale worked out with the weigh-ins (body fat, water, muscle and so on) comes beside it under `scale`, a line a day, with whether each trend moved by more than the weigh-ins scatter; that takes *Body weight* as well. |
| `muscle_balance` | Which muscles I've trained this week/month/all-time, or between any two dates (`from`/`to`), ranked + which I've neglected. |
| `get_programme` | My programmes (routines as a block of weeks with %1RM / RPE targets), and which week of the running one I'm in. |
| `search_exercises` | Which exercise ids match "romanian deadlift" or "rear delt, dumbbell"? The library (built in plus your own) with body part, target and equipment, so a routine the assistant writes uses the exact exercise. |
| `get_food_day` | What did I eat on a day, meal by meal, with the totals, the drinks, the supplements and that day's targets? |
| `get_food_history` | How did I eat over a range? Each logged day beside its targets, and weekly averages (weeks only for a range over two months). |
| `get_nutrition_targets` | What are my targets now, and how have they changed? |
| `get_food_check_in` | What does the weekly check-in make of it: the energy I burn, how sure it is, and the targets it proposes. |
| `get_food_and_weight` | Does what I log explain what my scale does? Week by week, with the verdict over the last four weeks. Weight only with *Body weight*, body fat only with *Measurements*. |
| `get_nutrients` | Which vitamins and minerals run low or high, from which foods, and for how much of my food that is known at all? |
| `search_foods` | Foods on my server with their portions, and my saved meals and recipes; without a query, the foods I logged or put in a recipe lately. |
| `get_recipe` | What goes in my lasagne, how much of each, and what is a serving? |
| `match_meal` | "2 eggs and 200 g skyr" as foods and amounts. It logs nothing. |
| `log_workout` | *Writes.* "I did dumbbell curls, 12 kg, 12/12/10" → a logged session in your history, on every device. Cardio too: "20 min treadmill at 3.5 mph, incline 7". Needs a token that may change Workouts: [The token](#the-token). |
| `create_routine` | *Writes.* "Squat 5 × 5 at 100 kg, plank 3 × 60 s, Tuesdays and Fridays" → a routine in your plan. Also a progression rule (`policy`, for the routine or one exercise), a rep range (`reps_min` to `reps`), supersets (the same `superset` label on neighbouring exercises) and the bands a band exercise starts with (`bands`, by your band names; a weight there is refused, since it would stop the bands from moving up). |
| `update_routine` | *Writes.* Rename, replace or append exercises, move to other weekdays; every slot keeps the settings you did not mention (its superset too). The same `policy`, `reps_min`, `superset` and `bands` as `create_routine`. `expected_revision` makes it all-or-nothing against what you saw. |
| `log_food` | *Writes.* "Two eggs, toast and a latte for breakfast" → entries in that meal, all or nothing: foods, recipes, saved meals, or a quick entry with the numbers you give. Needs Nutrition at Change directly. |
| `update_food_entry` | *Writes.* Another amount, meal or day for one entry. |
| `delete_food_entry` | *Writes.* Only with `confirm: true`; it answers what was deleted. |
| `create_recipe` | *Writes.* A pasted ingredient list, or foods with amounts → a recipe with its nutrition per serving. Needs Nutrition at Change directly. |
| `update_recipe` | *Writes.* Another name, number of servings, cooked weight or list of ingredients. Days it was logged on keep their values. |
| `create_food` | *Writes.* A product the catalogue does not have, from its label, per 100 g or per serving. Every account on the server can see it. Needs Nutrition at Change directly. |
| `correct_food` | *Writes.* "The fibre of this bread is wrong" → my own version of a catalogue food, with what that changes in recipes and saved meals. |
| `add_food_portion` | *Writes.* "My scoop is 32 g" → a portion of my own to log by. |
| `set_volume_weight` | *Writes.* "Half a cup of these beans is 87 g" → g, ml, cups and spoons all work for them. |
| `name_food` | *Writes.* "I call this can chickpeas" → a name of my own, which the search and `match_meal` find it by. The food keeps its real name. |
| `delete_routine` | *Writes.* Only with `confirm: true` and the `expected_revision` from `get_routine`. |
| `list_problem_reports` | What did I report from inside the app that is still open? |
| `get_problem_report` | One report: the note, the device, what happened before it and the screenshot ([PROBLEM_REPORTS.md](../../../docs/PROBLEM_REPORTS.md)). |
| `close_problem_report` | *Writes.* Closes a report with a line on what became of it. |
| `get_app_usage` | Which screens and buttons of the app are used most, and which hardly ever ([USAGE_STATS.md](../../../docs/USAGE_STATS.md))? |
| `get_health_overview` | What did my phone send from Health Connect: which types, since when, from which apps, with which gaps? |
| `get_health_days` | One line per day: steps, sleep, resting and average heart rate, HRV, energy, workouts, weight. Months fit in one answer. |
| `get_health_day` | Everything about one date: the night that ended then with its stages, naps, workouts, heart rate by the hour. |
| `get_health_samples` | Heart rate through a night or a workout, in buckets of minutes or every reading. |
| `get_health_records` | Single records as an app wrote them: a night with its stages, each blood pressure reading. |

The health tools need a token with **Health data** (off unless you tick it), and cycle tracking needs its own tick. How the
numbers of a day are made: [docs/HEALTH_DATA.md](../../../docs/HEALTH_DATA.md#the-numbers-of-a-day).

The food tools need a token with **Nutrition** (off unless you tick it) and a server that has them. A
value a food does not state is left out, never 0, and a total that misses some is listed under
`incomplete`. The numbers are the app's own; nothing is worked out twice.

`log_food` is always two calls. The first saves nothing and answers the foods, amounts and totals with
a `save_key`; the second is the same call with that key, after you agree. A save that differs from its
preview is refused, and one sent twice logs once.

`create_recipe` and `update_recipe` are two calls as well (`preview.ts`). An ingredient is a food by its id with an amount, or a
line of text the server matches as the app's recipe import does. `guessed` names every line matched from text or marked
`estimated`, and `unplaced` every line without a food or an amount: with one of those there is no `save_key`, and the server
refuses the save too. A recipe page is not fetched: the assistant passes on the ingredients. Nothing here deletes a recipe.

The five tools that write foods (`own-food-tools.ts`) are two calls each too. `values_for` says how much food the numbers are
for, and the server works out the values per 100. A preview lists what the label did not say (`unknown`), what does not add
up (`check`), foods that look the same (`already_there`), who will see it (`who_sees_it`) and, for a food that is in use, the
recipes and saved meals before and after. Values no food can have are refused. Nothing here deletes a food.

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
are pre-formatted into human-readable labels in `labels.ts` so the LLM doesn't need to
re-interpret them.

## Logging workouts

`log_workout` lets you tell your LLM what you did instead of tapping it in:

> "Log today: dumbbell curls, 12 kg, three sets of 12 except the last was 10. Then planks, 3 × 60 s."

The LLM turns that into exercises and sets; the tool matches the exercises against your library,
builds the workout the way the app's Finish button does (PR badges, the next suggested weight,
warm-ups kept out of volume) and saves it through your ForkLift server, so every signed-in
device shows it within half a minute. Asking for the same thing twice logs it once.

Exercise names are matched the way a CSV import matches them. A common name resolves to the
library's default variant ("shoulder press" is the barbell one, "leg press" the 45° sled), and the
reply shows what it was matched to so the LLM can check with you. What it will not do is pick
between two entries: "ez barbell spider curl" is two in the library, and a name like that, or one that
matches nothing, comes back as a question with candidates. It only creates one of your own
exercises when you confirm the library has none.

Weights go in the unit the LLM names (`unit`), converted when your profile is in the other. Once you have switched the
app between kg and lb, or restored a backup, a weight without one is refused, here and in the routine tools: the LLM may have read your
numbers before the switch. The LLM can name the unit and call again without asking you.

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

### What it does not do

- Supersets and per-side sets in a logged workout, and changing or deleting one. Do those in the app.
- Complete a planned session. A logged workout is freestyle: it counts in history, stats, records and the
  muscle map, but does not tick off a planned day.

## Working on it

`server.ts` registers the tools (`tools.ts`, `routine-tools.ts`, `write-tools.ts`, `food-tools.ts`,
`food-write-tools.ts`, `report-tools.ts`). `index.ts` serves them over stdio (`stdio.ts`), `serve-http.ts` over HTTPS (`http.ts`), both on the server's exercise catalogue when it is newer than the built-in one (`served-catalogue.ts`). `api-client.ts` makes the
calls. The only dependencies are the MCP SDK, Zod and `@forklift/core`.

`pnpm test` runs the suite. The `*.e2e.test.js` files start the real API with a throwaway Postgres, so they
need Docker. The rest seed a profile from `src/packages/core/demoSeed.ts` with the clock pinned.
