# scripts/

Build and release helpers. Each script explains itself at the top; this page says which one you
want. Run them from the repository root with Node 22 unless noted.

## Run by CI (keep them working)

| Script | What it does |
|---|---|
| `catalogue/validate.mjs` | Checks every entry in `catalogue/` (fields, words, ids) |
| `catalogue/build.mjs` | Builds the app's exercise files from `catalogue/`. `--check` fails when they are out of date |
| `android/check-fdroid.sh` | The F-Droid build has nothing from Google Play services, Firebase or ML Kit (classpath, manifest, plugin list) |
| `ci/fork-mr-pipelines.py` | GitLab mirror only: starts pipelines for merge requests from forks |

Frontend-only helpers (the list of strings, bundle size, the service worker stamp) live in
`frontend/scripts/`, and the API's in `api/scripts/`.
