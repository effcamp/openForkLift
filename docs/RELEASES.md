# Releases

Why it works this way is in [PLAN.md, Releases](../PLAN.md#releases). This page is the how.

## Releases happen by themselves

While the repository variable `AUTO_RELEASE` is `true`, every merge into `main` releases (#272): the
*Release* workflow starts on the push, and a server that follows `:stable` and the phones pick the new
version up on their own. So **merging is shipping**: what is not ready stays in its PR.

- Merges that come while a release runs share the next one.
- Only docs, tests, CI or chores since the last release: the run ends green after *plan*.
- A red run changes nothing for servers and phones, and opens the issue *The automatic release is
  failing*. The next good release closes it. Fix forward with another PR.
- A server updates without anyone looking, so a new image has to start with the compose file and
  `.env` of the release before: give a new setting a default, and keep one-time steps for what can wait.
- To hold releases for a while: `gh variable set AUTO_RELEASE --body false`.

## Ship a release by hand

1. Merge what should ship into `main` (PR titles in Conventional Commits: they make the version and notes).
2. Run the **Release** workflow on `main`: GitHub → *Actions* → *Release* → *Run workflow*, or
   `gh workflow run release.yml --ref main`, or the GitHub app on the phone.
3. Watch it: *plan* shows the version and the notes, then *checks*, *images*, *start* and *publish*. A red job
   stops the run before `release`, the tag, the GitHub Release or `:stable` change.

A change that needs a one-time step on an existing deployment goes in [UPGRADING.md](UPGRADING.md);
after the run, add a line to the GitHub Release's notes pointing at it.

Nothing to release (only `docs:`, `test:`, `chore:`, `ci:` since the last tag) ends the run green after *plan*.

What a release publishes:

| What | Where |
| --- | --- |
| Merge commit `chore(release): vX.Y.Z` | branch `release` |
| Tag `vX.Y.Z` | on that merge commit |
| GitHub Release, notes from the commits | Releases page, marked *latest* |
| `forklift-gym-api`, `forklift-gym-web`, `forklift-gym-mcp` | `ghcr.io/effcamp/forklift-<name>:X.Y.Z` and `:stable` |
| Android APK `openforklift-X.Y.Z.apk` (+ `.sha256`), signed, when the app changed ([below](#the-apk)) | attached to the GitHub Release |
| `android.json`: which app goes with this server version | attached to the GitHub Release |

The checks are the ones every PR runs: both workflows call `.github/workflows/checks.yml`. On a PR
(`pr.yml`) the last job, **checks passed**, is the one the ruleset on `main` requires before merging.
The ruleset also requires **PR title** (`pr-title.yml`): the title must be a Conventional Commit, of a type
listed in `scripts/pr-title.mjs`.

## Test the pipeline

Tick **test release** when running it (any branch). It runs everything, but publishes out of the way:
images as `:X.Y.Z-rc.<run number>`, the tag `vX.Y.Z-rc.<run number>` on the tested commit, and a GitHub
**pre-release**. `release` and `:stable` don't move, and the next real release ignores `-rc` tags.

Clean up afterwards: delete the pre-release and its tag on the Releases page. Its `-rc` images go by
themselves with a later release ([below](#old-images)).

## Old images

GHCR never deletes an image by itself. So after each release the *Clean images* workflow
(`scripts/clean-images.mjs`) leaves two versions of every image, **the latest release and the one before
it**, and deletes the rest: older releases, old `-rc` images and untagged leftovers. A server can go back one
version with `FORKLIFT_VERSION=X.Y.Z`, unless [UPGRADING.md](UPGRADING.md) says that a release changed the database too much for that; anything older has to be built from its tag. Git tags and
GitHub Releases all stay.

It leaves images newer than the latest release alone, and deletes nothing when `:stable` isn't the latest
release. Run it by hand to list what would go, or with **delete** ticked to delete it. GitHub can restore a
deleted version for 30 days (the package's settings, or the API).

## Old APKs

The same workflow (`scripts/clean-apks.mjs`) keeps the APKs of **the five newest releases that have one** and
deletes the older ones, and those of old `-rc` releases. The releases keep their notes and `android.json`.
A deleted APK can't be restored, only built again from its tag.

A phone takes the APK that its server's release names. So a server more than five app versions behind
can't update a phone that is even older, until the server itself is updated.

## Versions

`scripts/release-version.mjs` (tests beside it): highest `vX.Y.Z` tag, bumped by the commits since then.
`feat` → minor, `!` or `BREAKING CHANGE:` → major, and `fix`, `perf`, `refactor`, `build`, `revert` and
`chore(deps)` → patch. It also prints the Android
`version_code` (`major*1000000 + minor*1000 + patch`) the APK carries. Try it locally:

```sh
node scripts/release-version.mjs --notes /tmp/notes.md   # release=…, version=…, tag=…
```

Before pushing, `scripts/release-image-check.sh` checks every image: no env files (other than
`*.example`), private keys or keystores in it, nothing secret-looking in its history or environment, and
its source label pointing at this repo. A hit fails the run before anything is pushed.

`scripts/release-merge.sh check <sha>` is the plan step's merge check: it refuses when `release` has
anything `main` hasn't, so `release` can't drift.

## Starting the images

Before anything is published, the `start` jobs run the images that were just pushed as a server does
(`scripts/release-start.mjs`): the compose file, `.env.example` with a made-up database password, and the
mcp container on. A failure prints each container's log and stops the release.

- **Empty database**: this version's compose file. Every container has to turn healthy; the page, its
  script and `/mcp` have to answer through the gateway. Then it signs up as the phone app does, logs a workout
  and a meal, and reads them back.
- **Over the last release**: the last release's images, compose file and `.env.example` start first and get
  the profile. Then only the images change, as on a server that updates itself. The profile must still
  be there, and still signed in.

The API calls are in `scripts/release-profile.mjs`. The API's tests make the same calls on every pull
request, so a change that breaks them is red there. A profile is filled by the last release's own copy of
that file, so there is no need to keep an old call for it. What pull requests don't try is this version's
code on the last release's data: that happens first in the release.

It runs on a dev machine with Docker too, for any version on GHCR or tagged locally:

```sh
node scripts/release-start.mjs <version>
```

## One-time setup (repo admin)

1. **Deploy key** that may push `release` and `v*` tags: `ssh-keygen -t ed25519 -N '' -C forklift-release -f release_key`.
   Add `release_key.pub` under *Settings → Deploy keys* with **write access**. Add the private key
   `release_key` as the Actions secret **`RELEASE_DEPLOY_KEY`** (*Settings → Secrets and variables → Actions*).
   Delete both local files.
2. **Ruleset `release`** (branch `refs/heads/release`): restrict creations, restrict updates, restrict
   deletions, block force pushes; bypass: *Deploy keys*.
3. **Ruleset `release tags`** (tag `refs/tags/v*`): restrict creations, restrict updates, restrict
   deletions, block force pushes; bypass: *Deploy keys*. Only the workflow's key then makes or moves a
   version tag.
4. **Packages public**, so a server pulls without logging in. The packages link to this public repo
   through their source label and could be pulled anonymously after the first test run (December 2026).
   If one ever isn't: its *Package settings* → *Change visibility* → Public.

The workflow pushes with the deploy key over SSH. Test releases fall back to the job token when the
secret is missing; real releases refuse to start without it.

## Android signing key

Every APK update must be signed with the same key, or Android refuses to install it over the old one
(the user has to uninstall and loses the app's data). So the key is made once and kept for good: in a
password manager **and** an offline backup. Keep its passwords with it.

**Create it** (once, on any machine with a JDK; `-validity 10000` is about 27 years):

```sh
keytool -genkeypair -keystore forklift-release.jks -storetype PKCS12 \
  -alias forklift -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=ForkLift"
```

keytool asks for the password. The certificate ends up readable inside every APK, so keep `-dname` generic.

**Actions secrets** (*Settings → Secrets and variables → Actions*), or with `gh secret set <NAME>`:

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | the keystore file in base64: `base64 -w0 forklift-release.jks` (macOS: `base64 -i forklift-release.jks`) |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore password |
| `ANDROID_KEY_ALIAS` | `forklift` |
| `ANDROID_KEY_PASSWORD` | the key password; for a PKCS12 keystore the same as the keystore password |

**How the build uses it.** `src/apps/android/app/build.gradle` reads `ANDROID_KEYSTORE_FILE`
(a path), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and, optionally, `ANDROID_KEY_PASSWORD`
(defaults to the store password). With them set, the release build (`assembleRelease`)
is signed with the key; without them it stays unsigned (`app-*-release-unsigned.apk`), as for local
builds. Setting only some of them fails the build. The `apk` job decodes the secret to a
temporary file outside the checkout and passes its path:

```sh
printf '%s' "$ANDROID_KEYSTORE_BASE64" | base64 -d > "$RUNNER_TEMP/release.jks"
ANDROID_KEYSTORE_FILE="$RUNNER_TEMP/release.jks" ./gradlew assembleRelease
```

Check a signed APK with `apksigner verify --print-certs <apk>` (in the SDK's `build-tools/<version>/`):
its certificate SHA-256 must stay the same from release to release.

## The APK

The `apk` job runs beside `images`, after the checks (which include the app's Java tests). It sets up JDK 21 and the SDK packages for
`compileSdk`, then runs `scripts/release-apk.sh <version> <version_code> <out-dir>`:

1. builds the app for the phone (`build:mobile`, with `APP_BUILD=<version>`) and syncs it into
   `src/apps/android`;
2. runs `assembleRelease` with `-PforkliftVersionName=<version>` and
   `-PforkliftVersionCode=<version_code>` (a local build without them keeps the numbers in `build.gradle`);
3. checks with `aapt2` that the APK says `io.github.effcamp.forklift`, that versionName and that
   versionCode, and with `apksigner` that it is signed;
4. writes `openforklift-<version>.apk` and its `.sha256`.

**Only when the app changed.** Before building, `scripts/app-release.mjs source` makes a fingerprint of
what would go into the APK: the built page (with the version left out), the Android project's files and
the Capacitor plugins' versions. The last release's `android.json` holds the fingerprint of its app. The
same one means nothing changed for phones: the release gets no APK, and its `android.json` is a copy of the
last one. So every release, with an APK or not, says which app goes with it:

```json
{ "version": "0.7.0", "versionCode": 7000, "url": "https://github.com/…/openforklift-0.7.0.apk",
  "sha256": "…", "size": 26115157, "source": "<fingerprint>" }
```

`publish` attaches the files to the GitHub Release, and the job summary prints the signing certificate's
SHA-256. Compare it with the last release's: it must never change. A real release refuses to start
without the `ANDROID_*` secrets. A test release without them still builds and attaches
`openforklift-<version>-unsigned.apk`.

The first install is by hand, from the Releases page. From then on the app updates itself once its
server runs the new version ([design/APP_UPDATES.md](design/APP_UPDATES.md)). Test releases are never
offered: no server runs them.

Build it on a dev machine the same way (docs/DEV_ENVIRONMENT.md, *Building the Android app*). With a
throwaway key it shows the signing works without touching the real one:

```sh
keytool -genkeypair -keystore /tmp/throwaway.jks -storetype PKCS12 -alias forklift \
  -keyalg RSA -keysize 2048 -validity 30 -dname "CN=Throwaway" -storepass throwaway-pass
ANDROID_HOME=/opt/android-sdk ANDROID_KEYSTORE_FILE=/tmp/throwaway.jks \
  ANDROID_KEYSTORE_PASSWORD=throwaway-pass ANDROID_KEY_ALIAS=forklift \
  scripts/release-apk.sh 0.1.0-rc.1 100 /tmp/apk
```

Afterwards `git checkout src/apps/android/capacitor.settings.gradle`: `cap sync` rewrites it.
