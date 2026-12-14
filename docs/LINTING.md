# Linting, formatting and type checks

Three tools, one root config each, all run from the repo root:

| What | Tool | Config | Command |
|---|---|---|---|
| Type checks | TypeScript 7 (`tsc`, the native compiler once called tsgo) | each package's `tsconfig.json` | `pnpm typecheck` |
| Lint | [Oxlint](https://oxc.rs/docs/guide/usage/linter.html) with type-aware rules ([tsgolint](https://github.com/oxc-project/tsgolint)) | `.oxlintrc.json`, `oxlint-baseline.json` | `pnpm lint` |
| Format | [Biome](https://biomejs.dev/formatter/) (formatter only) | `biome.json` | `pnpm format`, `pnpm format:check` |

`pnpm check` runs all three, as the Release workflow's *format, lint, typecheck* check does, so run
it before you push. Each takes a second or a few (docs/perf/).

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
(`pnpm-workspace.yaml`) on the release tsgolint is built on, and bump the two together.

## Format: Biome, TypeScript first

`biome.json` formats `.ts`, `.tsx`, `.mts` and `.cts` files: two spaces, single quotes, no
semicolons, no trailing commas, arrow parentheses only when needed, 120 columns. That's the style
the code already had, so the conversion's diffs stay about types. JavaScript files are left as they
are: each one is formatted when it becomes TypeScript, which rewrites the file anyway. Biome's linter
is off (Oxlint lints).

## Editors

Oxlint and Biome both have VS Code extensions (`oxc.oxc-vscode`, `biomejs.biome`) that read these
configs; set Biome as the formatter for TypeScript files.
