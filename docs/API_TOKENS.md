# Scoped API tokens

A token is a key you make for **one program**: an AI assistant over [MCP](MCP_REMOTE.md), a
planner that writes your next week, a script that reads your weigh-ins. It sees, and if you allow
it changes, only the categories you tick, never more than your own profile can, and never another
profile.

Make them in **Settings → Integrations → API tokens**. A token is shown once; the server keeps
only its SHA-256 ([Better Auth](https://www.better-auth.com)'s api-key plugin makes, stores and
checks it, `src/services/api/grants.ts`; what it may reach is `tokens.ts`). An assistant connected
with OAuth ([MCP_REMOTE.md](MCP_REMOTE.md)) is listed on the same page and ends the same way.

## What a token can hold

Each category is **Off**, **See** or **Change directly**:

| Category | Covers in your profile | Most it can get |
|---|---|---|
| Workouts | the workout history, confirmed weights, your own exercises | Change directly |
| Plans & routines | routines, the weekly plan, the floating week (`queue`), rotations, programmes, date targets, your own exercises, how each exercise is loaded (per side or a single stack, the bar or machine weight) | Change directly |
| Body weight | weigh-ins, goal weight, weekly rate. What a scale measured with a weigh-in (body fat, water, muscle) comes with it only when Body measurements is allowed as well | Change directly |
| Body measurements | check-ins, your own fields, and the single tries of a guided round | Change directly |
| Notes | day notes, standing exercise notes | See |
| Nutrition | the food diary with its drinks and supplements, targets, the weekly check-in, your foods, saved meals and recipes | Change directly (diary entries, recipes and foods, as below) |
| Problem reports and app usage | what you reported from the app, screenshots included ([PROBLEM_REPORTS.md](PROBLEM_REPORTS.md)), and how often its screens and buttons are used ([USAGE_STATS.md](USAGE_STATS.md)) | Change directly (closing one) |
| Health data | everything the phone sent from Health Connect ([HEALTH_DATA.md](HEALTH_DATA.md)) but cycle tracking, with its history: heart rate, sleep, steps, energy, workouts, weight and body measurements, blood pressure and glucose, food and notes from other apps | See |
| Cycle tracking | what the phone sent about your cycle: periods, flow, ovulation tests, cervical mucus, basal temperature, sexual activity | See |

Health data also holds what another row may keep from the token, such as weight from a scale app. Both health rows
are off when a token is made and on the page where you connect an assistant, whatever it asks for, and a token or
connection from before they existed does not have them.

Nutrition is not in the profile document: it has its own procedures (below). What they answer keeps
to the other categories too: the day's note comes only with Notes, the weight goal, pace and trend behind
the check-in only with Body weight, the lifts beside it only with Workouts. Your sex, age and height are in none of these (a height that another app wrote is in Health data).

**What Nutrition at Change directly covers.** It logs, changes and deletes diary entries, creates and changes
recipes, adds and corrects foods, and keeps your own portions, your own names for foods and what a volume of a food weighs. It never deletes a
recipe or a food, and never touches targets, check-ins or supplements: those stay in the app.
A food it **adds** can be seen by every account on the server, as one added in the app; a **correction** of a catalogue
food, a portion, a name and a weight are yours alone. Recipes, foods and names came later than the diary (#576), and a token or connection that already had Change directly got them without being
asked again. See stays read only. To take it back, end the token or connection in Settings and make one with See.

Settings such as units, the week start and progression defaults ride along with any token that
sees anything (they are needed to read the rest the way the app does) and are never writable. All weights in
one read are in its `unit`. You can switch that in the app: the revision moves, so a write from before gets the 409.
Never in any token's read: progress photos, the pictures and notes of where the tape goes, the profile picture, your gym check-in cards, the
workout in progress and the server's sync bookkeeping. Workouts may name a photo or video by its hash; the file itself needs a signed-in
session.

## The calls

tRPC procedures (`src/services/api/trpc/router.ts`), all under `Authorization: Bearer ogt_…`: four for the gym
profile, and those for food, health and problem reports. The one plain route is the health export. Nothing else
accepts a token: not `auth.me`, not the sync, no account call.

| Procedure | Method | What it does |
|---|---|---|
| `tokenData.me` | GET | whose profile, and the token's name, scopes and expiry |
| `tokenData.get` | GET | the part of the profile the token may read, with `rev` (the records' cursor) |
| `tokenData.rev` | GET | just the revision, to read again only when it moved |
| `tokenData.put` | POST | `{ state, baseRev }`: the keys it may change, over the exact revision read |

Food (`src/services/api/trpc/token-food.ts`), for a token that holds Nutrition:

| Procedure | What it answers |
|---|---|
| `tokenFood.settings` | the meals of the day |
| `tokenFood.day` | a day's meals, drinks, supplements, totals and targets |
| `tokenFood.history` | each day of a range, supplements that count included, with its targets |
| `tokenFood.targets` | the targets of a day, the ones set, and every change |
| `tokenFood.checkIn` | the estimated burn, this week's proposal, the check-ins before |
| `tokenFood.nutrients` | vitamins and minerals over a range against the reference |
| `tokenFood.search` | foods of the catalogue on your server; nothing goes online |
| `tokenFood.library` | recent foods, saved meals and recipes |
| `tokenFood.recipe` | one recipe: ingredients with amounts, nutrition of all of it and of a serving |
| `tokenFood.match` | a meal in words as foods and amounts (a POST; it stores nothing) |
| `tokenFood.log` | logs foods, recipes, saved meals and quick entries into one meal, all or nothing (Change directly) |
| `tokenFood.update` | an entry's amount, or the meal or day it is in (Change directly) |
| `tokenFood.remove` | deletes an entry, and answers what it was (Change directly) |
| `tokenFood.writeRecipe` | creates a recipe or, with its `id`, changes one (Change directly) |
| `tokenFood.writeFood` | adds a food or corrects one, adds a portion or a name of your own, or says what a volume of a food weighs (Change directly) |

Health (`src/services/api/trpc/token-health.ts`), for a token that holds Health data or Cycle tracking: `tokenHealth.overview`,
`.days`, `.day`, `.samples`, `.records`, and the file `GET /api/health-records/export`. What they take and answer, with
examples: [HEALTH_DATA.md](HEALTH_DATA.md#reading-it).

Problem reports (`src/services/api/trpc/token-reports.ts`), for a token that holds them: `tokenReports.list`
(`closed` for the closed ones), `tokenReports.get` and `tokenReports.close` (a POST, Change directly), and
the usage counts with `tokenReports.usage` (`days`, 30 if left out).

`tokenFood.log` with `dryRun` saves nothing and answers what it would log. With a `key`, a call sent
again is done once. Each save counts as one write (below), however many foods it holds; a dry run
is none. Targets, check-in decisions and supplements are changed in the app only.

`tokenFood.writeRecipe` always goes in two steps. With `dryRun` it saves nothing and answers the recipe it
would save, its `lines` and a `digest`. The save is the same call with that `digest` instead of `dryRun`, and
is a `409 changed` when the recipe or a food in it was edited since. Give it a `key` too, so that a save sent
again is done once. An ingredient is a `foodId` with `amount` and `unit`, or a `text` such as "2 cups rolled
oats", matched to a food by the server's search as in the app's recipe import. A line with no food or no
amount has a `problem`, there is no `digest` then, and a save is a `422 unplaced`. When changing a recipe,
what is left out stays, `ingredients` replaces the whole list, and days it was logged on keep their values. No
page is fetched from the internet: send the ingredients.

`tokenFood.writeFood` goes in the same two steps, `dryRun` and then `digest`. `what` says which of four it is:

- `food`: without `id` a new food (`name` and `values`), with `id` a correction. `values` holds the `nutrients` and the
  `amount` and `unit` they are for, such as a serving of 30 g; the server works out the values per 100. What is left out of a
  new food is unknown, never 0, and of a correction it stays; `null` makes a value unknown. Correcting a catalogue food makes your own version of
  it ([FOOD_DETAILS.md](design/FOOD_DETAILS.md#correct-it)). A food you added is changed for everybody, and one that another account added is a `404`.
- `portion`: `foodId`, `label`, `quantity` and `unit`. The same label again replaces the size.
- `volume`: `foodId`, `amount`, `unit` and the `grams` that weighs.
- `names`: `foodId`, and the names to `add` and to `remove`. The answer's `names` has all of them `before` and `after`, and `same`: your other foods
  with one of these names.

The answer has the food `before` the change, `used` (your recipes and saved meals with that food, before and after) and
`checks` (values that don't add up, such as an energy that looks like kJ). Values no food has, such as more than 900 kcal in 100 g or more of something than the food weighs, are a `422 implausible`,
and a correction that changes nothing a `422 no_change`. Days that were logged keep their numbers.

Without a tRPC client they are plain HTTP. The answer is in `result.data`; a refusal has its message
in `error.message` and its code in `error.data.appCode`:

```sh
curl -H "Authorization: Bearer $TOKEN" https://gym.example.com/api/trpc/tokenData.get
curl -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"state": {"routines": [...]}, "baseRev": 42}' https://gym.example.com/api/trpc/tokenData.put
```

A write takes every key the token holds at Change directly. A key it may only see has to come back
unchanged (send back the document you were given) and is ignored; any other key is `403 scope`.
The server keeps the profile as records ([ARCHITECTURE.md](ARCHITECTURE.md#sync)) and writes only what differs from
the profile the token read, so the rest stays as stored and every device pulls the change. `baseRev` is required: a write over a revision
that moved is a `409` with the current scoped document, never a blind overwrite.

A planner that writes your week holds Plans at Change directly, reads `tokenData.get`,
changes `queue` or `routines`, and sends it back to `tokenData.put` with the revision it read.

## Limits and logs

- Per token: `TOKEN_READS_PER_MIN` (120) and `TOKEN_WRITES_PER_HOUR` (60); past them, `429` with
  `Retry-After`. A refused token is not counted against an address (256 random bits are nothing
  to guess), only its audit lines are throttled.
- Health exports: two at once, then `429`. Each counts as one read.
- At most 10 tokens per profile (connected assistants not counted). Each ends after 7, 30, 90
  (default) or 365 days, or when revoked.
- Making and revoking one, every write and every refused change are in the activity log (never the
  token).

## When a token stops working

Revoked in Settings, expired, **Sign out everywhere**, or a new
password. Each counts from the next request.

## Server settings

| Variable | Default | |
|---|---|---|
| `API_TOKENS` | on | `off` removes the calls and the Settings page (404) |
| `TOKEN_READS_PER_MIN` | 120 | reads per token per minute |
| `TOKEN_WRITES_PER_HOUR` | 60 | writes per token per hour |
| `MCP` | off | `on` when the mcp container runs: Settings shows its address |
