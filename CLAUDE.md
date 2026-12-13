# openForkLift

Monorepo mashing up forks of openNutrition (`apps/nutrition/`) and openGym (`apps/gym/`). See
README.md for layout and how to pull upstream.

- Each app has its own CLAUDE.md / AGENTS.md: read the one for the app you're working in.
- The apps are git subtrees of upstream (`upstream-nutrition`, `upstream-gym`). Keep edits inside
  `apps/*` focused so `git subtree pull --squash` stays easy; put new shared code in `packages/`.
- Don't rewrite or squash commits that touch `apps/*` subtree merges; `git subtree` relies on them.
- Licence is AGPL-3.0; keep upstream copyright lines and NOTICE files intact.
- Commit in small steps with clear messages.
