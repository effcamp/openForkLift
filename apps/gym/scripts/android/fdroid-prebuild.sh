#!/usr/bin/env bash
# The web part of the F-Droid build (flavour "fdroid", docs/APP_STORES.md), run by F-Droid's
# recipe before Gradle (fdroiddata: metadata/io.github.effcamp.forklift.yml, "prebuild"):
#   1. installs the frontend's packages exactly as locked and builds the phone bundle, with the
#      repository's 180 px animations only (no APP_MEDIA_DIR);
#   2. checks that no ML Kit plugin crept back into the Gradle build: the code scanner is the
#      app's own (zxing-cpp, CodeScannerPlugin.java) in every flavour.
# The Wear OS module (android/wear) is deleted by the recipe itself (its "rm" list) before this
# runs; settings.gradle only includes it when the folder is there.
#
# Run it from anywhere; it works on the checkout it lives in. On a developer machine it leaves
# the generated Capacitor files changed (git checkout frontend/android to undo).
set -euo pipefail
cd "$(dirname "$0")/../../frontend"

pnpm install --frozen-lockfile --ignore-scripts --filter ./
pnpm run build:mobile

if grep -q mlkit android/capacitor.settings.gradle android/app/capacitor.build.gradle; then
  echo "an ML Kit plugin is in the Gradle build"; exit 1
fi
echo "fdroid prebuild: phone bundle built, no ML Kit in the Gradle build"
