# Contributing to openNutrition

Thanks for taking a look. openNutrition tries to stay honest about its numbers, quick to log with and
easy to run at home. Contributions that keep it that way are very welcome.

## Before you start

- **Bugs:** open an [issue](https://github.com/DuarteSantos8/openNutrition/issues) with the steps that
  show it. A fix in a pull request is even better.
- **Anything bigger than a small fix:** open an issue first and say what you want to build. That saves you
  from writing something that does not fit, and it gets you an answer on the approach before the work.
- **Quick questions:** the [Discord](https://discord.gg/e62jY6fwVb) (the openGym server, which openNutrition
  shares).

## Project layout and running

See [README.md](README.md) and [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). In ForkLift this folder is
only the food backend; the screens are in `apps/gym/frontend`.

## Guidelines

- **Numbers stay honest.** Unknown is not zero: a missing value stays missing, a partial total shows as
  "≥ x", an estimate is flagged. Any change to how a target or a total is calculated comes with a test.
- **Logging stays fast.** The e2e suite counts taps for the common paths. If your change adds one, say why.
- **Every text in every language.** New strings go into all nine files in `src/i18n/`. Write for people, in
  plain sentences, no em dashes. If you can't translate, put the English text in and say so in the pull
  request.
- **Both themes, both platforms.** Check what you touched in the dark and the light theme, and remember that
  Android and iPhone get the same features.
- **Nothing leaves the user's server** unless they asked for it (a barcode lookup, an AI they set up). No
  analytics, no telemetry, no third-party SDKs that phone home.
- **Dependencies are a hard sell.** Use what is already there where you can.
- **Database changes** are Drizzle migrations in `drizzle/` and must work on a database that already has
  data in it.
- **Click through it** in a browser (and on a phone, if it is a phone thing) before you open the pull request.

## Pull requests

- One topic per pull request, with a short description of what changes for the person using the app.
- `npm test`, `npm run typecheck` and `npm run lint` pass.
- Screenshots for anything you can see, ideally in both themes.

Before a pull request can be merged, you sign the [Contributor License Agreement](CLA.md) once, by
posting the sentence the CLA bot asks for as a comment. It covers all your contributions, past and future.
Your contribution stays available under the project's licence, AGPL-3.0-or-later.
