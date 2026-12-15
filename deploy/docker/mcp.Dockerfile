# The optional MCP-over-HTTPS container (docs/MCP_REMOTE.md): mcp/src/http.ts on port 3100,
# proxied at /mcp by the web container. Built from the repo root, its only build context:
#
#   docker build -f deploy/docker/mcp.Dockerfile .
#   or through compose:  COMPOSE_PROFILES=mcp docker compose up -d --build
#
# The tools run the app's own training helpers (frontend/src/lib) the way the stdio server does, so
# the image keeps the repo's folders. It holds no data and no secret: no ./data mount, no SECRET.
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
COPY apps/gym/mcp/package.json ./apps/gym/mcp/
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm --filter opengym-mcp install --frozen-lockfile --prod --ignore-scripts

FROM node:26-alpine

ARG VERSION=dev
ARG VCS_REF=dev
ARG BUILD_DATE=unknown
LABEL org.opencontainers.image.title="forklift-gym-mcp" \
    org.opencontainers.image.description="Optional MCP server for ForkLift over HTTPS: lets an AI assistant read and, if you allow it, change your training plan and log, with a scoped token you make in Settings." \
    org.opencontainers.image.source="https://github.com/effcamp/openForkLift" \
    org.opencontainers.image.url="https://github.com/effcamp/openForkLift" \
    org.opencontainers.image.documentation="https://github.com/effcamp/openForkLift/blob/main/apps/gym/docs/MCP_REMOTE.md" \
    org.opencontainers.image.licenses="AGPL-3.0-or-later" \
    org.opencontainers.image.version=$VERSION \
    org.opencontainers.image.revision=$VCS_REF \
    org.opencontainers.image.created=$BUILD_DATE

RUN apk upgrade --no-cache
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/gym/mcp/node_modules ./apps/gym/mcp/node_modules

# The helpers the tools import, beside their package.json so node reads them as the ES modules
# they are.
COPY apps/gym/frontend/package.json ./apps/gym/frontend/
COPY apps/gym/frontend/src/lib ./apps/gym/frontend/src/lib
COPY apps/gym/mcp ./apps/gym/mcp
WORKDIR /app/apps/gym/mcp

ENV NODE_ENV=production
ENV MCP_PORT=3100
EXPOSE 3100
USER node
CMD ["node", "src/http.ts"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --spider -q "http://127.0.0.1:${MCP_PORT}/mcp/health" || exit 1
