# The optional MCP-over-HTTPS container (docs/MCP_REMOTE.md): src/services/mcp/serve-http.ts (http.ts) on port 3100,
# proxied at /mcp by the web container. Built from the repo root, its only build context:
#
#   docker build -f deploy/docker/mcp.Dockerfile .
#   or through compose:  COMPOSE_PROFILES=mcp docker compose up -d --build
#
# The tools run the app's own training logic (src/packages/core), so the image keeps the repo's folders. It holds no data and no secret: no ./data mount, no SECRET.
# Every request carries a scoped token, and every read and write goes through the api with it.
FROM node:26-alpine AS pnpm
# The pnpm version is the root package.json's packageManager field, so there is one place to bump it.
COPY package.json /tmp/root-package.json
RUN npm install -g --no-audit --no-fund "$(node -p "require('/tmp/root-package.json').packageManager.split('+')[0]")" \
 && npm cache clean --force
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY scripts/only-pnpm.mjs ./scripts/

FROM pnpm AS deps
COPY src/services/mcp/package.json ./src/services/mcp/
COPY src/packages/core/package.json ./src/packages/core/
COPY src/packages/exercise-catalogue/package.json ./src/packages/exercise-catalogue/
COPY src/packages/env/package.json ./src/packages/env/
# --config.minimum-release-age=0: the week-old rule (docs/DEPENDENCIES.md) is checked when the lockfile
# changes, by `pnpm install` on a dev machine, Dependabot and the Release workflow's checks. A frozen
# install can only take what the lockfile already names, so checking it again here only asks the
# registry about every package: most of this image's build time (docs/perf/images.md).
# Then drop what the server never loads: type declarations (@types/*, *.d.ts), TypeScript sources some
# packages ship (Node won't strip types under node_modules, so it can't run them) and source maps.
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm --filter '@forklift/mcp...' install --frozen-lockfile --prod --ignore-scripts --config.minimum-release-age=0 \
 && rm -rf node_modules/.pnpm/@types+* node_modules/.pnpm/undici-types@* \
 && find node_modules/.pnpm -type f \( -name '*.ts' -o -name '*.mts' -o -name '*.cts' -o -name '*.map' \) -delete

FROM node:26-alpine AS runtime

ARG VERSION=dev
ARG VCS_REF=dev
ARG BUILD_DATE=unknown
LABEL org.opencontainers.image.title="forklift-gym-mcp" \
    org.opencontainers.image.description="Optional MCP server for ForkLift over HTTPS: lets an AI assistant read and, if you allow it, change your training plan and log, with a scoped token you make in Settings." \
    org.opencontainers.image.source="https://github.com/effcamp/openForkLift" \
    org.opencontainers.image.url="https://github.com/effcamp/openForkLift" \
    org.opencontainers.image.documentation="https://github.com/effcamp/openForkLift/blob/main/docs/MCP_REMOTE.md" \
    org.opencontainers.image.licenses="AGPL-3.0-or-later" \
    org.opencontainers.image.version=$VERSION \
    org.opencontainers.image.revision=$VCS_REF \
    org.opencontainers.image.created=$BUILD_DATE

# As in api.Dockerfile: alpine's fixes now, and no npm or C headers at run time.
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /usr/local/include
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/src/services/mcp/node_modules ./src/services/mcp/node_modules
COPY --from=deps /app/src/packages/core/node_modules ./src/packages/core/node_modules
COPY --from=deps /app/src/packages/env/node_modules ./src/packages/env/node_modules

COPY src/packages/core ./src/packages/core
COPY src/packages/exercise-catalogue ./src/packages/exercise-catalogue
COPY src/packages/env ./src/packages/env
COPY src/services/mcp ./src/services/mcp
WORKDIR /app/src/services/mcp

ENV NODE_ENV=production
ENV MCP_PORT=3100
EXPOSE 3100
USER node
CMD ["node", "serve-http.ts"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --spider -q "http://127.0.0.1:${MCP_PORT}/mcp/health" || exit 1
