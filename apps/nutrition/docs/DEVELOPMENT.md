# Development

How to run, test and change openNutrition. Start with [CONTRIBUTING.md](../CONTRIBUTING.md) for the guidelines.


Requirements: Node.js 20.9+ (22 recommended). PostgreSQL is optional for development: the default
`DATABASE_URL=pglite:./data/pglite` runs Postgres in-process (WASM) and migrates automatically.

```bash
npm install
cp .env.example .env
npm run db:seed               # optional: bundled data
npm run dev                   # http://localhost:3000
```

After pulling a new migration, restart the dev server (PGlite migrates on start). In a git worktree, give it a real
`node_modules` (copy or install): `next build` (Turbopack) refuses a `node_modules` symlink that points outside
the project.

| Command | What it does |
| --- | --- |
| `npm run dev` / `build` | Next.js dev server, production build (`output: standalone`; runs `typecheck` first) |
| `npm start` | run the production build like the Docker image does (`scripts/start.sh`: standalone server + static files; `next start` does not work with `output: standalone`) |
| `npm run lint` / `typecheck` | ESLint (with the React Compiler rules), TypeScript 7 (`tsc`; ESLint uses TypeScript 6 through the `typescript` alias, see `package.json`) |
| `npm test` | unit + integration tests (Vitest, in-memory PGlite, no network) |
| `npm run test:e2e` | Playwright end-to-end tests (needs `npm run build` first) |
| `npm run db:generate` | create a migration after editing `src/db/schema.ts` |
| `npm run db:migrate` | apply migrations (also done on start with `AUTO_MIGRATE=true`) |
| `npm run db:seed` | import the bundled seed data (safe to rerun) |
| `npm run demo -- <url>` | a demo account with three weeks of meals, weigh-ins and measurements, through the API |
| `npm run import:usda -- <file>` | USDA FoodData Central JSON download |
| `npm run import:off -- <file> --country=switzerland` | Open Food Facts JSONL export |
| `npm run import:swiss -- <file.xlsx>` | Swiss Food Composition Database workbook |
| `npm run import:tfda -- <20_2.csv>` | Taiwan Food Nutrient Database CSV |
| `npm run import:dsld -- --query="creatine"` | NIH supplement labels |

All importers upsert by `(source, source_id)` and record a row in `import_runs`; rerunning updates records
instead of duplicating them.

Project layout and rules: [architecture.md](architecture.md). The short version: one Next.js 16 app
(App Router, `src/proxy.ts` instead of middleware) with the UI and a versioned JSON API under `/api/v1`,
PostgreSQL through Drizzle, Zod on every input, thin route handlers over `src/modules/*` services that take
`(db, user, input)`.


## Testing


- `npm test` runs 693 unit and integration tests: adaptive expenditure on simulated people, the check-in and
  its strength card, the openGym training maths (lift estimates, trends, session cost, protein meals, usual training time),
  imports from other apps (parsing, duplicates, undo), recipe links (with a private-network guard), the nutrient
  report, training-day targets, search ranking on real catalogue names, six language packs, passkey sign-up and sign-in against a software
  authenticator with real signatures (wrong origin, replayed challenge, last way in), nutrient scaling and unit conversion, totals with missing
  values, recipes, barcode normalisation and provider failures (timeouts, outages, caching, concurrent scans),
  AI response validation and the photo job, supplement compound/elemental maths, reminders, quiet hours and the
  test notification, accent colours (contrast in both themes), text size and motion preferences, the Today order, the offline
  outbox, weight trend, historical snapshots, authorisation and data isolation between users, the openGym
  link, import idempotency, search ranking, CSV export, migrations on existing rows, translations, text contrast
  of the light theme and every grey that carries words in both themes, the client's date around midnight, the page stack's history index and the edge swipe's decisions, and the iPhone app's side (server picker addresses, Apple Health
  values, dose reminders, the native bridge).
- `npm run test:e2e` runs 56 flows (one against a stand-in openGym server, `e2e/mock-opengym.mjs`) on a production build in mobile Chromium (with reduced motion, except the swipe-back spec): passkey sign-up and sign-in
  through Chromium's virtual authenticator, register and sign in with a password, targets,
  search and log, **scan a real EAN-13 barcode through a fake camera feed**, photograph a meal and confirm,
  supplements, drinks, Foods, swipes with real touch events, logging while offline, totals and charts, the
  tap-count budgets, your own portions, picking several foods, the check-in, imports, describe-your-meal,
  the label scanner, the nutrient report, the fasting timer, coach links, the fixes from the October 2026 review,
  320 px phones in English, German and French (nothing sideways, no value cut to "…"), a title, heading and
  landmarks on every screen, a keyboard that stays inside an open sheet, and the edge swipe back with real touch
  events (the page you came from shows underneath, a short swipe springs back, a long one lands at the old scroll position).
  Open Food Facts and the AI are replaced by local mocks; no keys or external services are used. Set
  `PW_CHROMIUM_PATH` to reuse an installed Chromium.

