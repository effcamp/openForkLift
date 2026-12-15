# openForkLift

One Android app for lifting and food, backed by small self-hosted services, rewritten from forks of
openGym (`apps/gym/`) and openNutrition (`apps/nutrition/`). PLAN.md holds the goals, architecture,
phases and decisions: read the parts a task touches (*Phases* for what comes next, *Decisions* before
reopening one) and keep it updated as work lands.
FEATURES.md holds the keep / rewrite / cut call for every upstream feature; issue #57 tracks which have
landed. When a PR lands a FEATURES.md item (a cut, a rewrite, a port), tick its line in #57 with the PR
number.

- **This is a rewrite.** `apps/gym` and `apps/nutrition` are upstream reference code (squashed subtrees),
  deleted part by part as replacements land. Don't `git subtree pull`; follow upstream with
  `git fetch upstream-gym main` / `upstream-nutrition` and the review process in PLAN.md.
- `apps/gym/CLAUDE.md` covers the gym app. `apps/nutrition` is only the food backend now (its
  handlers run inside the gym API): start from its `README.md` and `docs/DEVELOPMENT.md`, and trust
  the code where upstream docs disagree.
- **The repo is public.** Never commit real hostnames, domains, IPs, tokens or other secrets. Use
  placeholders (`example.com`, `<SERVER_IP>`, `<LAN_SUBNET>`); real values go only in the
  deployment's `.env`, which is gitignored.
- **No home-server or network setup in the repo** (hosting, updates, VPN, DNS, the dev machine's host
  and network): that lives outside it. The repo describes the app, its services and generic dev
  tooling (docs/DEV_ENVIRONMENT.md).
- App ID: `io.github.effcamp.forklift`. Never ship under upstream's `ch.duartesantos.*` ID or branding.
- **pnpm only** (docs/DEV_ENVIRONMENT.md#pnpm): one workspace, one `pnpm-lock.yaml`; `pnpm install` from
  the root. npm, npx and yarn are blocked in the repo; use `pnpm <script>` and `pnpm exec <bin>`.
- **Dependencies** (docs/DEPENDENCIES.md): pnpm installs nothing published less than a week ago
  (`minimumReleaseAge`), and Dependabot proposes updates weekly with the same cooldown. Shared versions
  live in the `catalog:` of `pnpm-workspace.yaml`.
- **Env** (docs/ENV.md): run services with the root `pnpm dev*` scripts, which load `.env` (committed,
  no secrets) then `.env.local` (gitignored). In a worktree, set your own ports in its `.env.local`.
- Licence AGPL-3.0; keep upstream copyright lines and NOTICE files intact.
- **Check user-facing changes in the app** before calling them done: `e2e/README.md` and the
  `validate-in-browser` skill (recorded browser session, per-worktree port).
- **Lint, format, types** ([docs/LINTING.md](docs/LINTING.md)): `pnpm check` from the root before you
  push (Biome format check, Oxlint with type-aware rules, `tsc` 7 in every package); `pnpm format` fixes the
  formatting. New lint problems fail; ones the code already had sit in `oxlint-baseline.json`, which
  only shrinks: after fixing some, run `pnpm lint --prune` and commit it.
- **Gym tests in the inner loop**: from `apps/gym/frontend`, run `pnpm test:changed` (or
  `pnpm test:related <files>`, `pnpm test:watch`) instead of the full 3 to 4 minute suite; run `pnpm test`
  once before you push. New test files run in Node; add `// @vitest-environment happy-dom` only if they
  need a DOM. Details: [docs/DEV_ENVIRONMENT.md](docs/DEV_ENVIRONMENT.md#running-only-the-tests-a-change-touches).
- **Dates and times** (issue #92): go through `apps/gym/frontend/src/lib/time.ts` (Temporal; Node-loadable,
  so the API and MCP use it too). An instant is epoch ms or `timestamptz`; a calendar day is `YYYY-MM-DD`,
  decided once on the device and never re-derived from an instant; a wall-clock time is `HH:MM` plus its
  zone. Never `new Date('YYYY-MM-DD')`, `toISOString().slice(0, 10)` for a local day, or ± 86 400 000 ms
  for "tomorrow". `pnpm test:tz [files]` (gym frontend) runs tests in UTC, Halifax and Lord Howe.
- **Node 26** everywhere (`.nvmrc`, `engines`), including Dockerfiles.
- **Android builds** (JDK, SDK, debug APKs, installing on a phone):
  [docs/DEV_ENVIRONMENT.md](docs/DEV_ENVIRONMENT.md#building-the-android-app).
- **Releases** ship by running the *Release* workflow ([docs/RELEASES.md](docs/RELEASES.md)). It runs
  the full checks, then publishes images, a tag and a GitHub Release, so run a real release only when
  asked; a test release (`-rc`) is fine for checking the pipeline.
- Practices (see PLAN.md *Development practices*): branches + PRs into protected `main`, Conventional
  Commits (the squash-merged PR title is the commit that counts), small commits. Database changes are Drizzle
  migrations that only roll forward: no down migrations or rollbacks; fix a bad one with a new one. CI
  runs in the Release workflow, not on every PR, so run what your change touches before you push.
  Don't rewrite or force-push `main`.
- **Merging.** Agents may squash-merge their own PRs once the change is checked. The maintainer says per
  chunk of work whether to merge, and names what they want to review themselves (usually features and
  functionality); leave those open. GitHub rulesets protect `main`, `release` and the release tags, so
  there are no local deny rules or hooks.
- **Secrets.** Agents own `.env.local` (dev-only secrets): read and edit it as needed, but never copy
  its values into commits, PRs, issues or logs. `.env.runner` holds only non-secret CI overrides of
  `.env`. Real secrets live in GitHub repository variables and secrets.

## Worktrees: every task gets its own

Several agents work in this repo at the same time, so **never share a checkout**. Each task gets its
own branch and its own git worktree.

- **The main checkout (the clone's root folder) stays on `main` and is never edited.** Use it
  only to fetch and to add or remove worktrees. Don't `checkout`/`switch` branches there.
- **Worktrees live in `.claude/worktrees/<name>`** (ignored by git). Claude Code's own worktree
  feature (`EnterWorktree`, `claude --worktree`) uses the same folder.
- **Branch from a fresh `origin/main`**, not from whatever is checked out. Name branches
  `<type>/<topic>` with Conventional Commit types (`feat/…`, `fix/…`, `docs/…`, `chore/…`,
  `refactor/…`, `test/…`, `ci/…`). If a tool picked another name, rename it before pushing
  (`git branch -m <type>/<topic>`).

```sh
# start: worktree from a fresh origin/main, its own port block and compose project in .env.local
cd <main checkout>
node scripts/worktree.mjs new <name> <type>/<topic> [--install gym-frontend,nutrition|all]
cd .claude/worktrees/<name>          # do all the work from here

# finish: push and open a PR into main
git push -u origin <type>/<topic>

# clean up after the PR is merged (from the main checkout): removes its containers and volumes,
# the worktree, its port slot, and the branch once GitHub shows the PR merged
node scripts/worktree.mjs rm <name>
git pull --ff-only                   # keep the main checkout's main current
```

A worktree made another way (e.g. Claude Code's `EnterWorktree`) gets its ports with
`node scripts/worktree.mjs env` run inside it. `node scripts/worktree.mjs list` shows every worktree,
its ports and its running containers. Details: [docs/DEV_ENVIRONMENT.md](docs/DEV_ENVIRONMENT.md).

What all worktrees share, and how not to step on each other:

- **Branches, tags and the stash are shared.** Only touch branches you created; never delete,
  rename, reset or force-push someone else's. Don't use `git stash` (another agent may pop your entry
  or you theirs); make a WIP commit on your branch instead.
- **One branch per worktree.** Git refuses to check out a branch that's already checked out in another
  worktree; don't get round that with `--force`. `git worktree list` shows who has what.
- **Never remove a worktree you didn't create.** `git worktree prune` is safe: it only forgets
  worktrees whose folder is already gone.
- **Ports and containers.** Use the ports in your worktree's `.env.local` (`WEB_PORT`, `GYM_WEB__PORT`, …),
  never an app's default port, and always run docker compose with that `.env.local` so
  `COMPOSE_PROJECT_NAME=forklift-<name>` keeps your containers, volumes and network apart. Tests that
  need Postgres use `packages/test-postgres` (Testcontainers, random ports).
- **Disk and memory.** Each worktree is a full checkout (~145 MB) plus its own `node_modules` (hard links into pnpm's shared store, so little extra disk). The machine fits about 3 to 4 full app stacks with a browser
  at once; stop yours when done. Remove the worktree once its branch is merged or abandoned.
