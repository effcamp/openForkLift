#!/usr/bin/env bash
# Checks a built image before the Release workflow pushes it (docs/RELEASES.md):
#   - no env files but *.example, no private keys or keystores in its filesystem
#   - no secret-looking build args or values in its history or config
#   - our labels (source = this repo), not upstream's
#
#   scripts/release-image-check.sh <image:tag> <expected source URL>
set -euo pipefail
image=${1:?image}
source_url=${2:?expected org.opencontainers.image.source}
fail=0

label=$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.source" }}' "$image")
if [ "$label" != "$source_url" ]; then
  echo "::error::$image: source label is '$label', expected '$source_url'"; fail=1
fi

files=$(docker create "$image" true)
trap 'docker rm -f "$files" >/dev/null' EXIT
bad=$(docker export "$files" | tar -t \
  | grep -v -E '(^|/)node_modules/' \
  | grep -E '(^|/)\.env(\.[^/]*)?$|(^|/)(id_rsa|id_ed25519|release_key)$|\.(jks|keystore|p12|pem|key)$' \
  | grep -v -E '\.env\.example$|^etc/(ssl|pki|ca-certificates)[^/]*/|^usr/(lib|share)/|^usr/local/lib/node_modules/' || true)
if [ -n "$bad" ]; then
  echo "::error::$image contains files that look like secrets:"; echo "$bad"; fail=1
fi

meta=$(docker history --no-trunc --format '{{ .CreatedBy }}' "$image"; docker image inspect --format '{{ json .Config.Env }}' "$image")
if grep -n -i -E 'ghp_|github_pat_|gh[osu]_[A-Za-z0-9]{20}|BEGIN [A-Z ]*PRIVATE KEY|(TOKEN|SECRET|PASSWORD|API_KEY)=[^ "$]' <<<"$meta"; then
  echo "::error::$image: its history or env has something secret-looking (above)"; fail=1
fi

[ "$fail" = 0 ] && echo "OK: $image: labels ours, no env files, keys or secret-looking values."
exit "$fail"
