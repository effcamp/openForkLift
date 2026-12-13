# Releases

Why it works this way is in [PLAN.md, Releases](../PLAN.md#releases). This page is the how.

## Ship a release

1. Merge what should ship into `main` (PR titles in Conventional Commits: they make the version and notes).
2. Run the **Release** workflow on `main`: GitHub → *Actions* → *Release* → *Run workflow*, or
   `gh workflow run release.yml --ref main`, or the GitHub app on the phone.
3. Watch it: *plan* shows the version and the notes, then *checks*, *images* and *publish*. A red job
   stops the run before `release`, the tag, the GitHub Release or `:stable` change.

Nothing to release (only `docs:`, `chore:`, `ci:`, … since the last tag) ends the run green after *plan*.

What a release publishes:

| What | Where |
| --- | --- |
| Merge commit `chore(release): vX.Y.Z` | branch `release` |
| Tag `vX.Y.Z` | on that merge commit |
| GitHub Release, notes from the commits | Releases page, marked *latest* |
| `forklift-gym-api`, `forklift-gym-web`, `forklift-gym-mcp`, `forklift-nutrition`, `forklift-nutrition-tools` | `ghcr.io/effcamp/forklift-<name>:X.Y.Z` and `:stable` |
| Android APK | _Phase 2: not built yet_ |

## Test the pipeline

Tick **test release** when running it (any branch). It runs everything, but publishes out of the way:
images as `:X.Y.Z-rc.<run number>`, the tag `vX.Y.Z-rc.<run number>` on the tested commit, and a GitHub
**pre-release**. `release` and `:stable` don't move, and the next real release ignores `-rc` tags.

Clean up afterwards: delete the pre-release and its tag on the Releases page, and the `-rc` image
versions under each package's *Package settings → Manage versions* (or leave them; nothing pulls them).

## Versions

`scripts/release-version.mjs` (tests beside it): highest `vX.Y.Z` tag, bumped by the commits since then.
`fix` → patch, `feat` → minor, `!` or `BREAKING CHANGE:` → major. It also prints the Android
`version_code` (`major*10000 + minor*100 + patch`) for the APK job to come. Try it locally:

```sh
node scripts/release-version.mjs --notes /tmp/notes.md   # release=…, version=…, tag=…
```

Before pushing, `scripts/release-image-check.sh` checks every image: no env files (other than
`*.example`), private keys or keystores in it, nothing secret-looking in its history or environment, and
its source label pointing at this repo. A hit fails the run before anything is pushed.

`scripts/release-merge.sh check <sha>` is the plan step's merge check: it refuses when `release` has
anything `main` hasn't, so `release` can't drift.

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
