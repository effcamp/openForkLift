# Linting, formatting and type checks

Three tools, one root config each, all run from the repo root:

| What | Tool | Config | Command |
|---|---|---|---|
| Type checks | TypeScript 7 (`tsc`, the native compiler once called tsgo) | each package's `tsconfig.json` (everything under `src/`, and e2e) | `pnpm typecheck` |
| Lint | [Oxlint](https://oxc.rs/docs/guide/usage/linter.html) with type-aware rules ([tsgolint](https://github.com/oxc-project/tsgolint)) | `.oxlintrc.json`, `oxlint-baseline.json` | `pnpm lint` |
| Format | [Biome](https://biomejs.dev/formatter/) (formatter only) | `biome.json` | `pnpm format`, `pnpm format:check` |
| Colours | `scripts/lint-colours.mjs`: no colour outside the theme ([src/packages/theme](../src/packages/theme/README.md)) | `colour-ok` comments | `pnpm lint:colours`; `pnpm theme --check` for the generated files |

`pnpm check` runs them all (stopping at the first that fails); the *format, lint,
typecheck* check on every PR and release runs them all and reports each. Run it before you push: each takes a second
or a few ([docs/perf/](perf/README.md)).

## Lint: strict rules and a baseline

`.oxlintrc.json` turns on what the TypeScript conversion aims for: Oxlint's correctness and
suspicious categories with the React (hooks and compiler rules), jsx-a11y, Vitest, import, promise,
node and unicorn plugins, and a strict type-aware set close to typescript-eslint's
*strict-type-checked* (no `any`, no unsafe use of `any`, no floating or misused promises, no
non-null assertions, exhaustive switches, nullish coalescing, type-only imports, ...). A few rules are
off on purpose; the config says why next to each.

The code had about 9,500 problems under these rules when they came in, so `oxlint-baseline.json`
counts them, per file and rule. `pnpm lint` (`scripts/lint.mjs`) then:

- **fails on a new problem**: a file has more problems of a rule than its baseline allows. A file
  without a baseline entry (a new file, or a `.js` file renamed to `.ts`) allows none.
- **fails when the baseline is too high**: problems were fixed, so the baseline must shrink. Run
  `pnpm lint --prune` and commit `oxlint-baseline.json`. The baseline only ever goes down.
- `pnpm lint --update-baseline` writes today's counts, growth included. Use it only with a reason in
  the PR (say, a rule turned on), never to get past a new problem in code you wrote.
- `pnpm lint <paths>` lints only those files against their baseline (it can't tell fixes apart,
  since type information differs when Oxlint sees fewer files). `pnpm lint --fix` applies Oxlint's
  safe fixes.

The `no-unsafe-*` rules are off for JavaScript files: without annotations nearly every value is
`any`, so they would flag nearly every line. They start counting when a file becomes TypeScript, and
the conversion fixes them then (or, where a file can't be fixed in the same change, adds its entries
with `--update-baseline` and says so).

To silence one line, use `// oxlint-disable-next-line <rule> -- why`; an unused disable comment is an
error.

Type-aware rules come from `oxlint-tsgolint`, which is built on one TypeScript release (7.0.2009 is
TypeScript 7.0.2 plus tsgolint patch 9). Keep `typescript` in the pnpm catalog
(`pnpm-workspace.yaml`) on the release tsgolint is built on, and bump the two together: `pnpm lint`
stops when they differ, and Dependabot proposes them in one group.

`pnpm lint` refuses to compare or write the baseline from a run that didn't finish cleanly (an exit
code other than 0 or 1, or anything on stderr, say a tsgolint crash), since missing diagnostics would
look like fixes.

## Function size

A function that does too much is hard to change safely, so two rules limit it: at most **20 branches**
(`eslint/complexity`: each `if`, `?:`, `&&`, `||`, `??` and loop counts) and **200 lines**
(`eslint/max-lines-per-function`, blank lines and comments left out). Tests are exempt.

The functions that were already bigger are in `oxlint-baseline.json` under `functions`, as their sizes
per file, largest first. `pnpm lint` then fails when

- a new function is over a limit, or
- an old one has more branches than its baseline, or more than 10 lines above it.

When you make one smaller, run `pnpm lint --prune` and commit the baseline: nothing fails without it, but
the function could grow back. When a change has to go into a large function, take a part of it out
first; a helper, a hook or a component of its own with its test. Moving a large function to another file
needs `pnpm lint --update-baseline`; check that only the move shows in the diff.

## Dates and times

`forklift/no-hand-made-days` is a rule of our own ([scripts/lint-days.mjs](../scripts/lint-days.mjs), loaded by
Oxlint as a JS plugin). A day is not 24 hours when the clocks change, and "today" is not the same day
everywhere, so calendar days and wall-clock times go through `src/packages/core/time.ts`
(`@forklift/core/time`). The rule refuses the ways to do it by hand, and says what to use:

| Not | But |
|---|---|
| `new Date(day + 'T12:00:00')`, `Date.parse(day + 'T00:00:00Z')` | `noonOf(day)`, `startOfDay(day)`, `instantAt(day, '18:30')` |
| `d.setDate(d.getDate() + 1)`, `ms + 86400000` for a day | `addDays(day, 1)`, `addMonths(day, 1)`, `daysBetween(a, b)` |
| `d.getDay()`, `new Date(y, m + 1, 0).getDate()` | `weekdayOf(day)`, `daysInMonth(day)` |
| `new Date().toISOString().slice(0, 10)` | `today()`, `today(zone)`, `dayOf(ms, zone)` |
| `30 * 24 * 3600e3` for a span of time | `30 * DAY_MS` |
| `for (d = from; d <= to; …)` | `eachDay(from, to)` |
| `current_date` in SQL | the day, passed in |

`DAY_MS` is for how long something is kept or how far back from now something reaches, never for the
next calendar day. Tests, benchmarks, scripts and `time.ts` itself are exempt. The rule reads one
expression at a time, so `new Date(day)` on a variable gets past it: don't.

`forklift/no-24-hour-times`, in the same file, is about what a person reads in the app: every time of day is
AM/PM, "1:12 PM" (issue #492). `fmtClock(ms)` writes an instant and `fmtClockTime('13:12')` a stored time, both
from `@forklift/core/format`. The rule covers `src/apps/client` and `src/packages/core` and refuses
`toLocaleTimeString`, Intl options with an hour, and a stored time (`x.time`, `clockOf(…)`) or one written out
from 13:00 on that goes into `t()`, a toast, a JSX child or a label. A time first put in a variable of another
name gets past it, and Java is not covered: there it is `FoodReminderPlan.clockText`. Stored, sent and exported
times stay `HH:MM`. A length of time is `fmtDuration` or `fmtStopwatch` (`lib/duration.ts`).

## Format: Biome, TypeScript first

`biome.json` formats `.ts`, `.tsx`, `.mts` and `.cts` files: two spaces, single quotes, no
semicolons, no trailing commas, arrow parentheses only when needed, 120 columns. That's the gym
code's own style, except that the gym code has many long lines, which Biome wraps. JavaScript files
are left as they are: each one is formatted when it becomes TypeScript, which rewrites the file
anyway. Biome's linter is off (Oxlint lints).

`src/packages/food` is left out: it is still in openNutrition's own style. Take it out of `biome.json`'s
ignore list when it is rewritten.

## Editors

Oxlint and Biome both have VS Code extensions (`oxc.oxc-vscode`, `biomejs.biome`) that read these
configs; set Biome as the formatter for TypeScript files.
