#!/usr/bin/env bash
# Builds the sideloaded release APK (PLAN.md, "Releases"; docs/RELEASES.md, "The APK").
#
#   scripts/release-apk.sh <version> <version_code> <out-dir>
#
# Builds the web app for the phone, syncs it into the Android project and runs
# assembleSideloadRelease with <version> as versionName and <version_code> as versionCode. When the
# ANDROID_KEYSTORE_* variables are set (docs/RELEASES.md, "Android signing key") the APK is signed
# and verified with apksigner; without them it stays unsigned and is named so. Then it checks what
# the APK says about itself and copies it to <out-dir>/openforklift-<version>.apk (or
# ...-unsigned.apk). The Release workflow runs this; it runs the same way on a dev machine with a
# JDK 21 and the Android SDK (docs/DEV_ENVIRONMENT.md).
set -euo pipefail

version=${1:?version, e.g. 0.1.0}
code=${2:?versionCode, e.g. 100}
out=${3:?output folder}
[[ "$code" =~ ^[0-9]+$ ]] || { echo "versionCode must be a number, got: $code" >&2; exit 1; }
: "${ANDROID_HOME:?set ANDROID_HOME to the Android SDK}"

root=$(cd "$(dirname "$0")/.." && pwd)
front="$root/src/apps/client"
android="$root/src/apps/android"
signed=false
[ -n "${ANDROID_KEYSTORE_FILE:-}" ] && signed=true

# The newest build-tools for apksigner and aapt2.
tools=$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)
[ -x "$tools/apksigner" ] && [ -x "$tools/aapt2" ] || { echo "No apksigner/aapt2 under $ANDROID_HOME/build-tools" >&2; exit 1; }

echo "::group::Web app for the phone"
# APP_BUILD stamps the release into the version the app shows, as the images do.
(cd "$front" && APP_BUILD="$version" pnpm run build:mobile)
echo "::endgroup::"

echo "::group::assembleSideloadRelease ($version, versionCode $code, signed: $signed)"
(cd "$android" && ./gradlew --no-daemon --stacktrace assembleSideloadRelease \
  -PforkliftVersionName="$version" -PforkliftVersionCode="$code")
echo "::endgroup::"

dir="$android/app/build/outputs/apk/sideload/release"
if $signed; then
  apk="$dir/app-sideload-release.apk"
  name="openforklift-$version.apk"
else
  apk="$dir/app-sideload-release-unsigned.apk"
  name="openforklift-$version-unsigned.apk"
fi
[ -f "$apk" ] || { echo "No APK at $apk" >&2; ls -l "$dir" >&2 || true; exit 1; }

# What the APK says about itself must be what was asked for.
# (Read it all, then take the first line: `| head -1` would end aapt2 with SIGPIPE under pipefail.)
badging=$("$tools/aapt2" dump badging "$apk")
badging=${badging%%$'\n'*}
echo "$badging"
for want in "name='io.github.effcamp.forklift'" "versionCode='$code'" "versionName='$version'"; do
  case "$badging" in
    *"$want"*) ;;
    *) echo "The APK does not say $want" >&2; exit 1 ;;
  esac
done

if $signed; then
  report=$(mktemp)
  "$tools/apksigner" verify --verbose --print-certs "$apk" > "$report" || { cat "$report" >&2; rm -f "$report"; exit 1; }
  grep -E '^Verified using v[0-9]' "$report"
  cert=$(grep -m1 'certificate SHA-256 digest' "$report" | sed 's/.*: //')
  rm -f "$report"
  [ -n "$cert" ] || { echo "apksigner printed no certificate" >&2; exit 1; }
  echo "Signing certificate SHA-256: $cert"
fi

mkdir -p "$out"
cp "$apk" "$out/$name"
(cd "$out" && sha256sum "$name" > "$name.sha256")
echo "apk=$out/$name"
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  {
    echo "apk=$out/$name"
    echo "name=$name"
    echo "signed=$signed"
    echo "cert=${cert:-}"
  } >> "$GITHUB_OUTPUT"
fi
