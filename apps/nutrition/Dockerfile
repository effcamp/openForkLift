# syntax=docker/dockerfile:1.7
# ForkLift nutrition tools: one-off jobs (migrations, seed, catalogue imports) against the gym
# stack's Postgres. Nutrition's handlers themselves run inside the gym API (apps/gym/api/Dockerfile
# bundles them); there is no nutrition server image any more.

#
# Dependencies come from the repo's pnpm workspace (one pnpm-lock.yaml at the root), passed in as
# the `workspace` build context; compose sets it. By hand, from apps/nutrition:
#   docker build --build-context workspace=../.. .
# `pnpm deploy` writes this app's own node_modules (dev dependencies included) into /app from the
# lockfile, so /app builds as a project of its own.

FROM node:26-bookworm-slim AS deps
# The pnpm version is the root package.json's packageManager field, so there is one place to bump it.
RUN --mount=type=bind,from=workspace,source=package.json,target=/tmp/root-package.json \
    npm install -g --no-audit --no-fund "$(node -p "require('/tmp/root-package.json').packageManager.split('+')[0]")" \
 && npm cache clean --force
WORKDIR /ws
COPY --from=workspace package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY --from=workspace scripts/only-pnpm.mjs ./scripts/
COPY package.json ./apps/nutrition/
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm --filter opennutrition deploy --frozen-lockfile /app
WORKDIR /app

FROM deps AS tools
COPY . .
CMD ["pnpm", "run", "db:migrate"]
