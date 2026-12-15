# Dependencies come from the repo's pnpm workspace (one pnpm-lock.yaml at the root), passed in as
# the `workspace` build context; compose sets it. By hand, from apps/gym:
#   docker build --build-context workspace=../.. ./api
# `pnpm deploy` writes a self-contained node_modules for this package alone, from the lockfile.
FROM node:26-alpine AS deps
# The pnpm version is the root package.json's packageManager field, so there is one place to bump it.
RUN --mount=type=bind,from=workspace,source=package.json,target=/tmp/root-package.json \
    npm install -g --no-audit --no-fund "$(node -p "require('/tmp/root-package.json').packageManager.split('+')[0]")" \
 && npm cache clean --force
WORKDIR /ws
COPY --from=workspace package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY --from=workspace scripts/only-pnpm.mjs ./scripts/
COPY package.json ./apps/gym/api/
COPY --from=workspace packages/db ./packages/db
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm --filter gym-api deploy --frozen-lockfile --prod /out/default \
 && pnpm --filter @forklift/db deploy --frozen-lockfile --prod /out/db

# The nutrition handlers this API serves (apps/gym/api/nutrition.ts): bundled with their
# dependencies into one file, beside a copy of nutrition's migrations, the bundled food catalogue
# (seeded on first start) and nutrition's one-off jobs (tools/). Build tools stay here.
FROM deps AS nutrition
COPY --from=workspace apps/nutrition/package.json ./apps/nutrition/
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm --filter opennutrition install --frozen-lockfile --ignore-scripts
COPY --from=workspace apps/nutrition/tsconfig.json ./apps/nutrition/
COPY --from=workspace apps/nutrition/src ./apps/nutrition/src
COPY --from=workspace apps/nutrition/drizzle ./apps/nutrition/drizzle
COPY --from=workspace apps/nutrition/scripts ./apps/nutrition/scripts
COPY --from=workspace apps/nutrition/seed ./apps/nutrition/seed
# What its operations take, shared with this API's own procedures (apps/nutrition/tsconfig.json, @contract).
COPY trpc/food ./apps/gym/api/trpc/food/
RUN node apps/nutrition/scripts/build-api.mjs --out /out/nutrition

FROM node:26-alpine AS default

ARG VERSION=dev
ARG VCS_REF=dev
ARG BUILD_DATE=unknown

LABEL org.opencontainers.image.title="forklift-gym-api" \
    org.opencontainers.image.description="ForkLift API: lifting and food in one self-hosted server." \
    org.opencontainers.image.source="https://github.com/effcamp/openForkLift" \
    org.opencontainers.image.url="https://github.com/effcamp/openForkLift" \
    org.opencontainers.image.documentation="https://github.com/effcamp/openForkLift#readme" \
    org.opencontainers.image.licenses="AGPL-3.0-or-later" \
    org.opencontainers.image.version=$VERSION \
    org.opencontainers.image.revision=$VCS_REF \
    org.opencontainers.image.created=$BUILD_DATE

WORKDIR /app

# The base image is rebuilt on node's schedule, not alpine's: between two node releases the
# alpine packages it ships (openssl above all) fall behind their fixes. Taking the upgrades at
# build time keeps the published image at alpine's current state without waiting for node.
RUN apk upgrade --no-cache

COPY package.json ./
COPY --from=deps /out/default/node_modules ./node_modules
# The one Postgres (packages/db, TypeScript Node runs as it is): its code, migrations and own
# node_modules. It sits outside node_modules because Node runs .ts files only from outside one.
COPY --from=deps /out/db /opt/forklift-db
ENV FORKLIFT_DB_MODULE=/opt/forklift-db/src/index.ts
COPY --from=nutrition /out/nutrition /opt/forklift-nutrition
ENV FORKLIFT_NUTRITION_API=/opt/forklift-nutrition/api.mjs
# For nutrition's one-off jobs, e.g. `docker compose exec api node /opt/forklift-nutrition/tools/import-usda.mjs <file>`.
ENV NUTRITION_MIGRATIONS=/opt/forklift-nutrition/drizzle NUTRITION_SEED=/opt/forklift-nutrition/seed

# Every module server.ts imports from the api root has to be named here (TypeScript too: Node strips
# the types as it loads them, outside node_modules only, which /app is): the image carries nothing
# else, and one that is missing only shows at boot, as ERR_MODULE_NOT_FOUND.
COPY server.ts http-error.ts push-messages.ts nudge.ts nudge-copy.ts checkin-reminder.ts checkin-copy.ts verify-error.ts password.ts sessions.ts rate-limit.ts media.ts queue.ts durable.ts admin-socket.ts recover.js recover.ts net-guard.ts share-log.ts tokens.ts oauth.ts records.ts nutrition.ts zone.ts ./
COPY trpc ./trpc/
# Run as the image's unprivileged `node` user (uid 1000), never root. /data is where compose mounts
# the data folder; on the host it must be writable by uid 1000 (server.ts says so and stops if not).
RUN mkdir -p /data && chown node:node /data
ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000
CMD ["node", "server.ts"]

# Every 30 s, so a fresh container reads "healthy" half a minute after it starts instead of after
# five (TrueNAS and Portainer wait for it before they call the app running, #844).
# wget is BusyBox's, already in the Alpine image, so nothing is added for it.
HEALTHCHECK --interval=30s \
            --timeout=5s \
            --start-period=20s \
            --retries=3 \
            CMD wget --spider -q "http://127.0.0.1:${PORT}/api/health" || exit 1

# npm itself is only a build-time tool here: the server is started with `node server.ts` and
# nothing in it spawns npm. Its bundled dependency tree (tar, brace-expansion, ...) is where
# every vulnerability the image scan ever reported lived — none of them was in a package the
# app uses. Gone from the published image.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
# Last, so every RUN above still has root and the container itself never does.
USER node
