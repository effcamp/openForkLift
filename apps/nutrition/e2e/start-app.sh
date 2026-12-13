#!/bin/sh
# Fresh database + seed, then the production server. Run `pnpm build` first.
set -e
cd "$(dirname "$0")/.."
rm -rf e2e/.tmp/db e2e/.tmp/uploads
export DATABASE_URL="pglite:e2e/.tmp/db"
pnpm exec tsx scripts/seed.ts
PORT="${E2E_PORT:-3200}" HOSTNAME=localhost exec sh scripts/start.sh
