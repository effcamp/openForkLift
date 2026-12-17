# @forklift/exercise-catalogue

The exercise catalogue the app, the API and the MCP server run on (#252), with its data version.

- **Edit** exercises in `catalogue/exercises/`, one JSON file per body part (see `catalogue/README.md`), then run
  `node scripts/catalogue/build.mjs`. It writes `data.js`, `texts/` and `version.json` here; never
  edit those by hand.
- **Version.** `version.json` has a `serial` that the build raises by one whenever the content's
  `hash` changes, so a change needs nothing more than the build. If two branches both change the
  catalogue, the second to merge rebuilds and gets the next serial.
- **Built in.** Every build of the app carries this copy, so it works on first launch and offline.
- **Served.** The API answers `exercises.version`, `exercises.catalogue` and `exercises.texts` (tRPC,
  no sign-in needed: the data is public). The server updates with each release; a phone may run an
  older app. After a sync the app asks for the server's version and, when its serial is higher than
  the one it runs, downloads the catalogue and its texts, keeps them on the device (IndexedDB) and
  starts with them from the next launch (`src/apps/client/lib/catalogue-update.ts`). The MCP server
  asks once when it starts.
- **Ids never change**, so workouts, routines and per-exercise settings stay valid in every version.
- Your own exercises, hidden exercises and per-exercise settings are profile data in the `gym`
  schema and sync, not part of the catalogue.
