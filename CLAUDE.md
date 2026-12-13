# openForkLift

One Android app for lifting and food, backed by small self-hosted services, rewritten from forks of
openGym (`apps/gym/`) and openNutrition (`apps/nutrition/`). **Read PLAN.md first**: goals,
architecture, phases and decisions live there. Keep it updated as work progresses.

- **This is a rewrite.** `apps/gym` and `apps/nutrition` are upstream reference code (squashed subtrees),
  deleted part by part as replacements land. Don't `git subtree pull` any more; follow upstream with
  `git fetch upstream-gym main` / `upstream-nutrition` and the review process in PLAN.md.
- Each upstream app has its own CLAUDE.md / AGENTS.md: read it when working in that folder.
- **The repo is public.** Never commit real hostnames, domains, IPs, tokens or other secrets. Use
  placeholders (`example.com`, `<NAS_IP>`, `<LAN_SUBNET>`, `<ROUTER_IP>`); real values go only in the
  deployment's `.env` on the NAS, which is gitignored.
- App ID: `io.github.effcamp.forklift`. Never ship under upstream's `ch.duartesantos.*` ID or branding.
- Licence AGPL-3.0; keep upstream copyright lines and NOTICE files intact.
- Practices (see PLAN.md): branches + PRs into protected `main`, Conventional Commits, small commits,
  tests with CI, migrations only. Don't rewrite or force-push `main`.
