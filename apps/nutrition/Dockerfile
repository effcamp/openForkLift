# syntax=docker/dockerfile:1.7
# openNutrition: multi-stage build.
#   target "app"   (default) - the Next.js standalone server, small runtime image
#   target "tools"           - full dependencies for seeding, imports and migrations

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

FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm run build

FROM deps AS tools
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
CMD ["pnpm", "run", "db:migrate"]

FROM node:26-bookworm-slim AS app
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 AUTO_MIGRATE=true UPLOAD_DIR=/data/uploads
RUN groupadd -r app && useradd -r -g app -d /app app && mkdir -p /data/uploads && chown -R app:app /data
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public
COPY --from=build --chown=app:app /app/drizzle ./drizzle
USER app
EXPOSE 3000
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
