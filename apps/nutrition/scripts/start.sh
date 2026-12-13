#!/bin/sh
# Run the production build the way the Docker image does: Next's standalone server with its static
# files, public/ and the migrations next to it (`next start` refuses output: standalone).
# The standalone server changes into its own folder, so relative paths in DATABASE_URL (pglite:)
# and UPLOAD_DIR are made absolute here first.
set -e
cd "$(dirname "$0")/.."
root=$(pwd)
out=.next/standalone
# In the repo's pnpm workspace, Next traces from the workspace root, so the server sits at the app's
# path inside the standalone folder. In the Docker image (its own root) it is at the top.
[ -f "$out/apps/nutrition/server.js" ] && out="$out/apps/nutrition"
[ -f "$out/server.js" ] || { echo "No build found: run pnpm build first" >&2; exit 1; }
rm -rf "$out/.next/static" "$out/public" "$out/drizzle"
cp -r .next/static "$out/.next/static"
cp -r public "$out/public"
cp -r drizzle "$out/drizzle"
case "${DATABASE_URL:-}" in
  pglite:/*|pglite:memory*) ;;
  pglite:*) DATABASE_URL="pglite:$root/${DATABASE_URL#pglite:}"; export DATABASE_URL ;;
esac
case "${UPLOAD_DIR:-}" in
  ""|/*) ;;
  *) UPLOAD_DIR="$root/$UPLOAD_DIR"; export UPLOAD_DIR ;;
esac
exec node "$out/server.js"
