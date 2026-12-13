#!/usr/bin/env bash
# Builds and signs the Android release APK on the release machine, the way openGym's is:
# gradle builds it unsigned, then zipalign and apksigner (Android SDK build-tools) sign it with the
# release key. The key and its password are never in this repository and never on a command line:
# apksigner reads the password from a file.
#
# Usage: mobile/scripts/build-android-release.sh [out-dir]
#   ON_KEYS      folder with opennutrition-release.keystore, keystore.pass and key.alias
#                (default /root/.config/opennutrition; see docs/APP_STORES.md, "Android")
#   ANDROID_HOME the Android SDK (default /opt/android-sdk)
#   GRADLE_ARGS  extra gradle arguments (default: two workers, for a machine that must not run hot)
#   NODE22       folder with a Node 22 or newer, which the Capacitor CLI needs (default /opt/node22/bin, if there)
#   NO_AAB=1     only the APK (no Google Play bundle)
# Out, in out-dir (default: here):
#   openNutrition-<version>.apk (+ .sha256)  the APK handed out as a file: updates itself (sideload)
#   openNutrition-<version>.aab              the Google Play bundle: Play updates it (play: no
#                                            updater, no REQUEST_INSTALL_PACKAGES, no USE_EXACT_ALARM)
# Both are the same app with the same key, so the Play build installs over the APK and keeps the data.
set -euo pipefail

MOBILE=$(cd "$(dirname "$0")/.." && pwd)
OUT=$(mkdir -p "${1:-$PWD}" && cd "${1:-$PWD}" && pwd)
KEYS=${ON_KEYS:-/root/.config/opennutrition}
KS="$KEYS/opennutrition-release.keystore"; PASS="$KEYS/keystore.pass"; ALIAS_FILE="$KEYS/key.alias"
for f in "$KS" "$PASS" "$ALIAS_FILE"; do [ -f "$f" ] || { echo "missing $f" >&2; exit 1; }; done
ALIAS=$(cat "$ALIAS_FILE")
export ANDROID_HOME=${ANDROID_HOME:-/opt/android-sdk}
BT=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)
NODE22=${NODE22:-/opt/node22/bin}
[ -x "$NODE22/node" ] && export PATH="$NODE22:$PATH"
GRADLE_ARGS=${GRADLE_ARGS:---max-workers=2}

cd "$MOBILE"
VER=$(node -p "require('./package.json').version")
[ -d node_modules/@capacitor/android ] || pnpm install --frozen-lockfile --filter ./
# The on-phone app ("Use on this phone only") is part of the Android app: built in the repository
# root unless it is there already (ON_LOCAL_REBUILD=1 builds it again).
if [ "${ON_LOCAL_REBUILD:-0}" = 1 ] || [ ! -f ../.local-out/local/built.json ]; then
  (cd .. && nice -n 19 node scripts/local/build.mjs)
fi
# The shell and the on-phone app into www, then www and the plugin list into the Android project.
pnpm run build:android
[ -f android/app/src/main/assets/public/index.html ] || { echo "the shell is not in the Android project" >&2; exit 1; }
[ -f android/app/src/main/assets/public/app-index.html ] || { echo "the on-phone app is not in the Android project" >&2; exit 1; }

TASKS="assembleSideloadRelease"; [ "${NO_AAB:-0}" = 1 ] || TASKS="$TASKS bundlePlayRelease"
(cd android && nice -n 19 ./gradlew --no-daemon $GRADLE_ARGS clean $TASKS)
UNSIGNED=android/app/build/outputs/apk/sideload/release/app-sideload-release-unsigned.apk
[ -f "$UNSIGNED" ] || { echo "gradle left no $UNSIGNED" >&2; exit 1; }

NAME="openNutrition-$VER.apk"
"$BT/zipalign" -f -p 4 "$UNSIGNED" "$OUT/.aligned.apk"
"$BT/apksigner" sign --ks "$KS" --ks-pass "file:$PASS" --ks-key-alias "$ALIAS" \
  --out "$OUT/$NAME" "$OUT/.aligned.apk"
rm -f "$OUT/.aligned.apk" "$OUT/$NAME.idsig"

# What was built: the certificate (its SHA-256 is public: it is how a phone knows an update is ours),
# and the package, version and SDK levels the APK itself states.
"$BT/apksigner" verify --print-certs "$OUT/$NAME" | grep -i "SHA-256"
"$BT/aapt2" dump badging "$OUT/$NAME" | grep -E "^(package|sdkVersion|targetSdkVersion|uses-permission)"
BUILT=$("$BT/aapt2" dump badging "$OUT/$NAME" | sed -n "s/^package: name='\([^']*\)' versionCode='\([^']*\)' versionName='\([^']*\)'.*/\1 \3/p")
[ "$BUILT" = "ch.duartesantos.opennutrition $VER" ] || { echo "the APK says '$BUILT', expected ch.duartesantos.opennutrition $VER" >&2; exit 1; }
(cd "$OUT" && sha256sum "$NAME" > "$NAME.sha256")
ls -la "$OUT/$NAME" "$OUT/$NAME.sha256"

[ "${NO_AAB:-0}" = 1 ] && exit 0
# An app bundle is signed like a jar; Play checks it with the upload key and builds the APKs it
# hands out with the app signing key (the same key: it was given to Play with PEPK).
AAB="$OUT/openNutrition-$VER.aab"
cp android/app/build/outputs/bundle/playRelease/app-play-release.aab "$AAB"
# Only the store password from the file: -keypass:file on the same file fails, and without it
# jarsigner takes the store password for the key too.
jarsigner -keystore "$KS" -storepass:file "$PASS" -sigalg SHA256withRSA -digestalg SHA-256 "$AAB" "$ALIAS" >/dev/null
jarsigner -verify "$AAB" | grep -q "jar verified" || { echo "the bundle did not verify" >&2; exit 1; }
# The Play build must not carry what Play refuses for this app.
MAN=$(unzip -p "$AAB" base/manifest/AndroidManifest.xml | strings)
for p in REQUEST_INSTALL_PACKAGES USE_EXACT_ALARM; do
  ! grep -q "android.permission.$p" <<<"$MAN" || { echo "the Play bundle asks for $p" >&2; exit 1; }
done
ls -la "$AAB"
