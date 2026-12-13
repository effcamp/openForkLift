# openForkLift

One Android app for lifting and food, backed by small self-hosted services, rewritten from forks of
openGym (`apps/gym/`) and openNutrition (`apps/nutrition/`). **Read PLAN.md first**: goals,
architecture, phases and decisions live there. Keep it updated as work progresses.

- **This is a rewrite.** `apps/gym` and `apps/nutrition` are upstream reference code (squashed subtrees),
  deleted part by part as replacements land. Don't `git subtree pull` any more; follow upstream with
  `git fetch upstream-gym main` / `upstream-nutrition` and the review process in PLAN.md.
- Each upstream app has its own CLAUDE.md / AGENTS.md: read it when working in that folder.
- **The repo is public.** Never commit real hostnames, domains, IPs, tokens or other secrets. Use
  placeholders (`example.com`, `<SERVER_IP>`, `<LAN_SUBNET>`); real values go only in the
  deployment's `.env`, which is gitignored.
- **No home-server or network setup in the repo** (hosting, updates, VPN, DNS, dev machine): that lives
  outside it. The repo describes the app and its services generically.
- App ID: `io.github.effcamp.forklift`. Never ship under upstream's `ch.duartesantos.*` ID or branding.
- **pnpm only** (docs/DEV_ENVIRONMENT.md#pnpm): one workspace, one `pnpm-lock.yaml`; `pnpm install` from
  the root. npm, npx and yarn are blocked in the repo; use `pnpm <script>` and `pnpm exec <bin>`.
- **Env** (docs/ENV.md): run services with the root `pnpm dev*` scripts, which load `.env` (committed,
  no secrets) then `.env.local` (gitignored). In a worktree, set your own ports in its `.env.local`.
- Licence AGPL-3.0; keep upstream copyright lines and NOTICE files intact.
- **Check user-facing changes in the app** before calling them done: `e2e/README.md` and the
  `validate-in-browser` skill (recorded browser session, per-worktree port).
- **Gym tests in the inner loop**: from `apps/gym/frontend`, run `pnpm test:changed` (or
  `pnpm test:related <files>`, `pnpm test:watch`) instead of the full 3 to 4 minute suite; run `pnpm test`
  once before you push. New test files run in Node; add `// @vitest-environment happy-dom` only if they
  need a DOM. Details: [docs/DEV_ENVIRONMENT.md](docs/DEV_ENVIRONMENT.md#running-only-the-tests-a-change-touches).
- Practices (see PLAN.md): branches + PRs into protected `main`, Conventional Commits, small commits,
  tests with CI, migrations only. Don't rewrite or force-push `main`.

## Worktrees: every task gets its own

Several agents work in this repo at the same time, so **never share a checkout**. Each task gets its
own branch and its own git worktree.

- **The main checkout (`/work/projects/openForkLift`) stays on `main` and is never edited.** Use it
  only to fetch and to add or remove worktrees. Don't `checkout`/`switch` branches there.
- **Worktrees live in `.claude/worktrees/<name>`** (ignored by git). Claude Code's own worktree
  feature (`EnterWorktree`, `claude --worktree`) uses the same folder.
- **Branch from a fresh `origin/main`**, not from whatever is checked out. Name branches
  `<type>/<topic>` with Conventional Commit types (`feat/…`, `fix/…`, `docs/…`, `chore/…`,
  `refactor/…`, `test/…`, `ci/…`). If a tool picked another name, rename it before pushing
  (`git branch -m <type>/<topic>`).

```sh
# start: worktree from a fresh origin/main, its own port block and compose project in .env.local
cd /work/projects/openForkLift
node scripts/worktree.mjs new <name> <type>/<topic> [--no-media] [--install gym-frontend,nutrition|all]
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
- **Disk and memory.** Each worktree is a full checkout (~375 MB, mostly exercise media; ~145 MB with
  `--no-media`) plus its own `node_modules` (hard links into pnpm's shared store, so little extra disk). The machine fits about 3 to 4 full app stacks with a browser
  at once; stop yours when done. Remove the worktree once its branch is merged or abandoned.
