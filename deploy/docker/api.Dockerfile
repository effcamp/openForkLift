# The API image. Built from the repo root, which is its only build context:
#   docker build -f deploy/docker/api.Dockerfile .
#
# The image keeps the repo's folders (/app/src/services/api, /app/src/packages/db): Node runs the TypeScript
# as it is, and it strips types only outside node_modules. A workspace package is a link from
# node_modules to its own folder, so it has to be a folder here too, not a copy in node_modules as
# `pnpm deploy` would make it.
FROM node:26-alpine AS pnpm
# The pnpm version is the root package.json's packageManager field, so there is one place to bump it.
COPY package.json /tmp/root-package.json
RUN npm install -g --no-audit --no-fund "$(node -p "require('/tmp/root-package.json').packageManager.split('+')[0]")" \
 && npm cache clean --force
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY scripts/only-pnpm.mjs ./scripts/

FROM pnpm AS deps
COPY src/services/api/package.json ./src/services/api/
COPY src/packages/contract/package.json ./src/packages/contract/
COPY src/packages/core/package.json ./src/packages/core/
COPY src/packages/exercise-catalogue/package.json ./src/packages/exercise-catalogue/
COPY src/packages/db/package.json ./src/packages/db/
COPY src/packages/env/package.json ./src/packages/env/
# --config.minimum-release-age=0: the week-old rule (docs/DEPENDENCIES.md) is checked when the lockfile
# changes, by `pnpm install` on a dev machine, Dependabot and the Release workflow's checks. A frozen
# install can only take what the lockfile already names, so checking it again here only asks the
# registry about every package: most of this image's build time (docs/perf/images.md).
# Then drop what the server never loads: type declarations (@types/*, *.d.ts), TypeScript sources some
# packages ship (Node won't strip types under node_modules, so it can't run them) and source maps.
# @electric-sql/pglite (27 MB) is an optional peer of drizzle-orm that the lockfile pairs with it for
# the tests; the server talks to Postgres through postgres.js only (src/packages/db/index.ts).
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm --filter '@forklift/api...' install --frozen-lockfile --prod --ignore-scripts --config.minimum-release-age=0 \
 && rm -rf node_modules/.pnpm/@electric-sql+pglite@* \
 && rm -rf node_modules/.pnpm/@types+* node_modules/.pnpm/undici-types@* \
 && find node_modules/.pnpm -type f \( -name '*.ts' -o -name '*.mts' -o -name '*.cts' -o -name '*.map' \) -delete

# The nutrition handlers this API serves (src/services/api/nutrition.ts): bundled with their
# dependencies into one file, beside a copy of nutrition's migrations, the bundled food catalogue
# (seeded on first start) and nutrition's one-off jobs (tools/). Build tools stay here.
FROM pnpm AS nutrition
COPY src/packages/contract/package.json ./src/packages/contract/
COPY src/packages/core/package.json ./src/packages/core/
COPY src/packages/exercise-catalogue/package.json ./src/packages/exercise-catalogue/
COPY src/packages/env/package.json ./src/packages/env/
COPY src/packages/food/package.json ./src/packages/food/
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm --filter '@forklift/food...' install --frozen-lockfile --ignore-scripts --config.minimum-release-age=0
COPY src/packages/food ./src/packages/food
COPY catalogue/foods ./catalogue/foods
COPY src/packages/contract ./src/packages/contract
COPY src/packages/core ./src/packages/core
COPY src/packages/env ./src/packages/env
COPY tsconfig.base.json ./
RUN node src/packages/food/build.mjs --out /out/nutrition

FROM node:26-alpine AS runtime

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

COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/src/services/api/node_modules ./src/services/api/node_modules
COPY --from=deps /app/src/packages/contract/node_modules ./src/packages/contract/node_modules
COPY --from=deps /app/src/packages/core/node_modules ./src/packages/core/node_modules
COPY --from=deps /app/src/packages/db/node_modules ./src/packages/db/node_modules
COPY --from=deps /app/src/packages/env/node_modules ./src/packages/env/node_modules
COPY src/packages/contract ./src/packages/contract
COPY src/packages/core ./src/packages/core
COPY src/packages/exercise-catalogue ./src/packages/exercise-catalogue
COPY src/packages/db ./src/packages/db
COPY src/packages/env ./src/packages/env
COPY src/services/api ./src/services/api
COPY --from=nutrition /out/nutrition /opt/forklift-nutrition
ENV FORKLIFT_NUTRITION_API=/opt/forklift-nutrition/api.mjs
# For nutrition's one-off jobs, e.g. `docker compose exec api node /opt/forklift-nutrition/tools/import-usda.mjs <file>`.
ENV NUTRITION_MIGRATIONS=/opt/forklift-nutrition/migrations NUTRITION_SEED=/opt/forklift-nutrition/seed

# Where `node recover.js` (docs/SELF_HOSTING.md) and the server start from.
WORKDIR /app/src/services/api
# Run as the image's unprivileged `node` user (uid 1000), never root. /data is where compose mounts
# the data folder; on the host it must be writable by uid 1000 (server.ts says so and stops if not).
RUN mkdir -p /data && chown node:node /data
ENV NODE_ENV=production
# The release, which /api/health answers with.
ARG APP_BUILD=dev
ENV APP_BUILD=$APP_BUILD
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
# The C headers for building native addons (/usr/local/include) go too: nothing is compiled here.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /usr/local/include
# Last, so every RUN above still has root and the container itself never does.
USER node
