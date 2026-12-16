# Dependencies

How dependency updates reach the repo, and what to do when a security fix can't wait (#99).

## The week rule

Most supply-chain attacks (a hijacked maintainer account publishing a poisoned version) are found
and the version pulled within days. So nothing new comes in until it is **a week old**:

- **Dependabot** (`.github/dependabot.yml`) proposes a version only after a 7-day `cooldown`.
- **pnpm** refuses to install a version younger than `minimumReleaseAge: 10080` minutes (7 days),
  set in `pnpm-workspace.yaml`. It covers transitive packages and installs by hand (`pnpm add`,
  `pnpm update`), and `pnpm install --frozen-lockfile` checks every lockfile entry against it. That
  asks the npm registry about every package, so in CI one job does it (the one with lint), on every PR and
  release; the other jobs and the image builds skip it.

If `pnpm add foo` fails with "within the minimumReleaseAge cutoff", take the newest version that is
a week old (`pnpm add foo@<version>`), or wait.

## Dependabot

Every Monday, for each ecosystem:

| Ecosystem | Where | Grouping |
| --- | --- | --- |
| npm (the one pnpm workspace, catalog included) | `/` | one PR for all minor and patch updates; each major alone |
| Gradle | `src/apps/android` | one PR for minor and patch; each major alone |
| Docker base images | `deploy/docker` | one PR for minor and patch; each major alone |
| Docker Compose images (Postgres only; our own images are ignored) | `deploy` (and its copy in `apps/gym`, docs/UPGRADING.md) | one PR for minor and patch; a Postgres major alone |
| GitHub Actions (pinned to commit SHAs) | `/` | one PR for minor and patch; each major alone |

PR titles start with `chore(deps)`, so the squash-merged commit follows Conventional Commits. A
major is a piece of work, not housekeeping (see #90 for what Capacitor 9 or Vitest 5 took): read its
upgrade guide, run what it touches, and for Capacitor build the APK and try it on a phone. A Gradle
PR, even a grouped minor one, changes what the APK is built from: build the APK before merging it.

Not covered, so check these by hand when you bump the matching thing:

- Node itself stays on 26 (`.nvmrc`, `engines`); `node` image and `@types/node` majors are ignored
  until we decide to move.
- `POSTGRES_IMAGE` in `src/packages/test-postgres/index.ts` should follow the compose file's Postgres.
- `@aparajita/capacitor-secure-storage` has no Capacitor 9 release; the `overrides` in
  `pnpm-workspace.yaml` point its Capacitor dependencies at 9. Drop them when it ships one.
- `archiver-utils` (under Testcontainers) and `@esbuild-kit/core-utils` (under drizzle-kit) ask for old
  `glob` and `esbuild` versions with open advisories, and have no newer release. Two more `overrides`
  give them patched ones; the comments there say when to drop each.

The folders under `apps/` move as the rewrite deletes upstream code: keep the directories in
`dependabot.yml` in step.

## Base images in CI

An outage of Docker Hub (2026-12-16) failed every PR and release, and it limits how much an address may
pull without an account. So CI pulls copies: the *Mirror images* workflow (`.github/workflows/mirror-images.yml`) copies the images we use to
`ghcr.io/effcamp/mirror-*` every day (amd64 only), the checks start Postgres from there, and the Release
workflow builds on them (`build-contexts`). The Dockerfiles and the compose file keep the original names,
so Dependabot, a server and a build on your machine work as before.

When a PR changes a base image's tag, `pnpm test:scripts` fails until the new tag is in the mirror's list
and in the workflow that uses it. Push those to the PR's branch: the mirror runs there, then rerun the checks.

## Weekly audit

The *Audit* workflow (`.github/workflows/audit.yml`) runs `pnpm audit --audit-level high` every
Monday and can be run by hand. pnpm 12 writes `pnpm-lock.yaml` as two YAML documents, which GitHub's
dependency graph can misread, so a Dependabot alert may never appear for an npm package. The audit
asks the npm registry directly; a red run means a high or critical advisory matches the lockfile.

## A security fix that can't wait

The cooldown only delays *version* updates. In order:

1. **Dependabot security updates** open a fix PR as soon as an advisory lands, with no cooldown.
   They need *Dependabot alerts* and *Dependabot security updates* on under Settings → Code
   security. Merge it once it passes. Dependabot runs pnpm with our `minimumReleaseAge`, so a fix
   published days ago can fail its install; then add the step 2 exclude to its branch.
2. **No advisory yet, or Dependabot missed it** (see the audit above): bump the package by hand in a
   PR. pnpm will refuse the new version for its first week, so add the exact version to
   `minimumReleaseAgeExclude` in `pnpm-workspace.yaml` in the same PR:

   ```yaml
   minimumReleaseAgeExclude:
     - some-package@1.2.4
   ```

   Say why in the PR, and remove the entry once the version is a week old.
3. **Want Dependabot to open the PR anyway:** add the package to that ecosystem's
   `cooldown.exclude` in `dependabot.yml`, let it open the PR, then remove the exclude once it has
   merged. The pnpm exclude from step 2 is still needed for the install.
