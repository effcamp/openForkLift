# Documentation

Start with [ARCHITECTURE.md](ARCHITECTURE.md) for how the code fits together, and the table *Where
things live* in the root [CLAUDE.md](../CLAUDE.md) for where a change goes.

## Running ForkLift

| Guide | Read it when |
|---|---|
| [SELF_HOSTING.md](SELF_HOSTING.md) | You set up or look after a server: compose, HTTPS, sign-in, backups, troubleshooting |
| [SELF_HOSTING_HTTPS.md](SELF_HOSTING_HTTPS.md) | You want valid certificates on your LAN without exposing the server |
| [UPGRADING.md](UPGRADING.md) | You update a server: the one-time steps between releases |
| [MCP_REMOTE.md](MCP_REMOTE.md) | Claude or another assistant should use ForkLift's tools at `/mcp` |
| [API_TOKENS.md](API_TOKENS.md) | A program should see or change only some of your data |
| [FOOD_DATA.md](FOOD_DATA.md) | You want to import foods, or know where the food data comes from |
| [PROBLEM_REPORTS.md](PROBLEM_REPORTS.md) | You report a problem from the app, have reports filed on GitHub, or work on one |
| [HEALTH_DATA.md](HEALTH_DATA.md) | You send Health Connect to your server, or want a script or an assistant to read it, or to delete it |
| [USAGE_STATS.md](USAGE_STATS.md) | You want to know which parts of the app are used, or decide what to improve or cut |

Every setting of a deployment is explained in [`deploy/.env.example`](../deploy/.env.example).

## Working on the code

| Guide | Read it when |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | You want the map: app, services, packages, sync |
| [DEV_ENVIRONMENT.md](DEV_ENVIRONMENT.md) | You set up a machine or a worktree, run tests, or build the Android app |
| [API_CONTRACT.md](API_CONTRACT.md) | You change an API call, its answer, or what the profile stores |
| [ENV.md](ENV.md) | You add or change an environment variable |
| [LINTING.md](LINTING.md) | Lint, format or type checks complain |
| [DEPENDENCIES.md](DEPENDENCIES.md) | You add or update a dependency |
| [RELEASES.md](RELEASES.md) | You ship a release |
| [perf/](perf/README.md) | You measure builds, tests or bundle size |

Beside the code they describe: the [MCP server](../src/services/mcp/README.md), the
[food package](../src/packages/food/README.md), the [theme](../src/packages/theme/README.md) (the app's colours), the [built exercise catalogue](../src/packages/exercise-catalogue/README.md) (versioned, served by the API), the [end-to-end tests](../e2e/README.md) and the
[exercise catalogue](../catalogue/README.md).

## Design notes

Why a feature works the way it does.

| Note | Covers |
|---|---|
| [SET_TYPES](design/SET_TYPES.md) | Drop sets and rest-pause: the set row and how totals are counted |
| [LIST_VIEW](design/LIST_VIEW.md) | The workout screen: one list, and how its exercises fold |
| [COMBINE_ROUTINES](design/COMBINE_ROUTINES.md) | More than one routine in a session |
| [SESSION_TARGETS](design/SESSION_TARGETS.md) | Exact rows for one planned workout, written from outside |
| [PROGRESSION_RULES](design/PROGRESSION_RULES.md) | How the app decides what to lift next, and how to add a rule |
| [SHORT_ON_TIME](design/SHORT_ON_TIME.md) | The quick version of a workout, and why it never hurts the stats |
| [EASY_SESSION](design/EASY_SESSION.md) | A workout made easier for today, with the top set optional and no trace in the next targets |
| [TIMED_MODES](design/TIMED_MODES.md) | Circuits, AMRAP, EMOM, intervals and the run/walk program, and how to add one |
| [DELOAD_WEEKS](design/DELOAD_WEEKS.md) | Deload weeks without a programme |
| [FATIGUE_SETS_MODEL](design/FATIGUE_SETS_MODEL.md) | How hard sets feed the recovery map |
| [NUTRITION_TARGETS](design/NUTRITION_TARGETS.md) | How calorie and macro targets are worked out |
| [FOOD_AND_WEIGHT](design/FOOD_AND_WEIGHT.md) | How the app tells whether the food log explains the scale |
| [PANTRY](design/PANTRY.md) | What is at home: putting shopping away with the scanner, logging and cooking from it, and what "used up" keeps |
| [FOOD_DETAILS](design/FOOD_DETAILS.md) | A food's own page: note, names of one's own, pictures (how big, where they are kept), and "Correct it", a version of one's own of a catalogue food |
| [SCALE](design/SCALE.md) | Reading a body scale over Bluetooth: when it listens, what it shows and saves, openScale's history, its values over time and when one has changed, and how to add a scale |
| [WALKS](design/WALKS.md) | Walks another app saved to Health Connect: which ones Home suggests, what a yes or a no keeps, and where the calories come from |
| [MEASURING](design/MEASURING.md) | The guided round of body measurements: where the tape goes, two tries, when a difference is a change and where the error figures come from, how an older app keeps the data, and the Bluetooth tape: its messages, what a press does, what is not proven |
| [FOOD_SEARCH_SCRIPTS](design/FOOD_SEARCH_SCRIPTS.md) | Searching foods named in Chinese, and adding another script |
| [EXERCISE_MUSCLES](design/EXERCISE_MUSCLES.md) | How the catalogue says what an exercise trains: patterns and muscle shares |
| [APP_UPDATES](design/APP_UPDATES.md) | How the Android app updates itself, and when |
| [SYNC](design/SYNC.md) | How the profile is kept as records, and how devices and the server exchange them |
| [SYNC_SIMULATOR](design/SYNC_SIMULATOR.md) | The random orders of edits that check the sync: how to run them, read a failure and list a known one |
| [FOOD_CATALOGUE](design/FOOD_CATALOGUE.md) | The general food data apart from yours: schemas, stable ids, backups |
