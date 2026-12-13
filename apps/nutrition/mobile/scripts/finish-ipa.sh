#!/usr/bin/env bash
# Signs the App Store build of the iPhone app on the release machine (Linux, no Mac needed).
#
# The Mac runner (.github/workflows/ios.yml) compiles the app and leaves an unsigned IPA with the
# shell already inside (mobile/www, nothing secret or licensed in it). This puts the App Store
# provisioning profile in, takes the entitlements from that profile (HealthKit, team) and signs with
# the Apple Distribution certificate, with rcodesign (https://github.com/indygreg/apple-platform-rs).
#
# Usage:
#   mobile/scripts/finish-ipa.sh <App-unsigned.ipa> <dist.p12> <p12-password-file> <profile.mobileprovision> [out.ipa]
# After: upload it (docs/APP_STORES.md, "Upload").
set -euo pipefail

IPA=${1:?unsigned IPA}; P12=${2:?distribution .p12}; P12PASS=${3:?file with the .p12 password}
PROFILE=${4:?App Store provisioning profile}
MOBILE=$(cd "$(dirname "$0")/.." && pwd)
ROOT=$(cd "$MOBILE/.." && pwd)
BUNDLE_ID=$(node -p "require('$MOBILE/capacitor.config.json').appId")
VERSION=$(node -p "require('$MOBILE/package.json').version")
OUT=${5:-"$PWD/openNutrition-$VERSION.ipa"}
RCODESIGN=${RCODESIGN:-rcodesign}
WORK=$(mktemp -d "${TMPDIR:-/tmp}/finish-ipa.XXXXXX")
trap 'rm -rf "$WORK"' EXIT

unzip -q "$IPA" -d "$WORK/ipa"
APP="$WORK/ipa/Payload/App.app"
[ -d "$APP" ] || { echo "$IPA has no Payload/App.app" >&2; exit 1; }
[ -f "$APP/public/index.html" ] || { echo "$IPA has no shell in App.app/public" >&2; exit 1; }

# The IPA must come from this checkout's commit: the shell, the plugins and these checks change together.
if [ -f "$WORK/ipa/ci-commit.txt" ]; then
  CI_SHA=$(cat "$WORK/ipa/ci-commit.txt"); HERE=$(git -C "$ROOT" rev-parse HEAD)
  [ "$CI_SHA" = "$HERE" ] || { echo "the IPA is from $CI_SHA, this checkout is $HERE" >&2; exit 1; }
  rm "$WORK/ipa/ci-commit.txt"
fi
# The on-phone app inside (App.app/public) is built separately (scripts/local/build.mjs): it must come
# from a commit whose app code is this checkout's, or the phone would run other screens than the server.
[ -f "$APP/public/app-index.html" ] && [ -f "$APP/public/local/w/worker.js" ] || { echo "$IPA has no on-phone app in App.app/public" >&2; exit 1; }
if [ -f "$WORK/ipa/local-commit.txt" ]; then
  LOCAL_SHA=$(cat "$WORK/ipa/local-commit.txt")
  git -C "$ROOT" diff --quiet "$LOCAL_SHA" HEAD -- src local public scripts/local package.json package-lock.json \
    || { echo "the on-phone app is from $LOCAL_SHA, whose app code differs from this checkout" >&2; exit 1; }
  rm "$WORK/ipa/local-commit.txt"
fi
PLIST_VERSION=$(python3 -c "import plistlib,sys;print(plistlib.load(open(sys.argv[1],'rb'))['CFBundleShortVersionString'])" "$APP/Info.plist")
[ "$PLIST_VERSION" = "$VERSION" ] || { echo "the IPA says $PLIST_VERSION, mobile/package.json says $VERSION (MARKETING_VERSION in the Xcode project)" >&2; exit 1; }

cp "$PROFILE" "$APP/embedded.mobileprovision"
openssl smime -inform der -verify -noverify -in "$PROFILE" -out "$WORK/profile.plist" 2>/dev/null
python3 - "$WORK/profile.plist" "$WORK/entitlements.plist" "$BUNDLE_ID" <<'PY'
import plistlib, sys
p = plistlib.load(open(sys.argv[1], 'rb'))
e = dict(p['Entitlements'])
e['get-task-allow'] = False
assert e['application-identifier'].endswith('.' + sys.argv[3]), f"profile is for {e['application-identifier']}, the app is {sys.argv[3]}"
# Apple Health (OnHealthPlugin.swift) needs HealthKit on the App ID and in the profile; without it the
# app still works, and Settings → iPhone app says Apple Health is not available.
if not e.get('com.apple.developer.healthkit'):
    print('WARNING: the profile has no HealthKit: Apple Health will not work in this build')
plistlib.dump(e, open(sys.argv[2], 'wb'))
print('profile:', p['Name'], '| team', p['TeamIdentifier'][0], '| expires', p['ExpirationDate'])
PY

"$RCODESIGN" sign --p12-file "$P12" --p12-password-file "$P12PASS" --entitlements-xml-file "App:$WORK/entitlements.plist" "$APP"

(cd "$WORK/ipa" && rm -f "$OUT" && python3 -m zipfile -c "$OUT" Payload)
echo "signed: $OUT ($(du -h "$OUT" | cut -f1))"
