# local: openNutrition on the phone alone

The Android app can run without any server ("Use on this phone only" in the app's first screen).
Then everything a server does happens inside the app:

- `worker.ts` is the server. It runs in a Web Worker: the same route handlers as `src/app/api`
  (the table in `routes.gen.ts` is generated), over PGlite (Postgres as WebAssembly) kept in
  IndexedDB. There is no sign-in: the person holding the phone is the one user
  (`LOGIN_REQUIRED=false`, see `src/modules/account/local.ts`).
- `client.ts` is the page's side: `apiFetch` (src/lib/client/transport.ts) hands every `/api/...`
  request to the worker instead of the network.
- `shims/` replaces what only exists in Node: crypto, the file system (photos go to IndexedDB),
  sharp (the canvas resizes photos), web push (there is nobody to push from).
- `scripts/local/build.mjs` builds it: the worker bundle, the catalogue as a ready-made database
  (`seed.bundle`, public-domain USDA data only), and the screens as a static export of the same
  Next.js app. `mobile/scripts/build-android-release.sh` puts the result into the APK.

Nothing here is used by a normal server build.
