# App updates on Android

The Android app keeps itself up to date (#272). It is only installed from this repository's releases, so
no store does it. The web app comes with the server.

## Which version

The server goes first. The app asks its server which version it runs (`/api/health`), reads that
release's `android.json` on GitHub, and downloads the APK named there when its `versionCode` is higher
than the installed one. So the phone is never offered an app its server does not know yet. A release that
changed nothing in the app points at the app before it ([RELEASES.md](../RELEASES.md#the-apk)), so it
brings nothing to install.

The app looks after the first sync of each start, when it comes back to the front after three hours, when
Settings → About is opened (not again within a minute), and at once when the server pauses syncing because
the app is too old ([API_CONTRACT.md](../API_CONTRACT.md)). The download (about 26 MB) waits for a
connection that is not metered, unless someone taps *Update*, *Download update* or *Install update*.

A downloaded update stays until the next one is complete and checked (#600). Each version has a file of its
own, and the older one is deleted last, so the version the app names is always the one in the file, also
when Android ends the app halfway. A server that names an older version than the one that waits changes
nothing.

## When it goes in

Android closes an app to replace it, so this happens when nobody is using it:

- the app has been out of sight for 15 minutes. A look at the camera or a message is not leaving;
- no workout is open and no rest runs;
- the last install was at least 20 hours ago, so at most about one a day. This does not count while
  syncing is paused.

`JobScheduler` starts it, so it also works when Android has already closed the app. Settings →
About downloads an update on one tap (*Download update*) and puts it in on another (*Install update*), so
the app does not close on someone who only wanted to look. *Update* on Home and on the paused-sync line
does both at once.

*Install update* and *Update* put in the newest (#600): the tap looks first, downloads a newer version if
there is one, and installs it. The one that waits goes in when the look gets no answer in 6 seconds (12 when
the app was already looking), or when the download fails or takes over 3 minutes. A workout started during
the download is not cut off: the update then goes in later, by itself or on the next tap.

## What Android asks

- **Once**: whether ForkLift may install apps (*Allow from this source*). Until then Home shows a line
  with *Update*, which opens that page and carries on afterwards.
- After that, from Android 12, an app may update itself without a question
  (`UPDATE_PACKAGES_WITHOUT_USER_ACTION`), as long as it targets a recent Android version. If a phone asks
  anyway, the background install stops without showing anything and Home offers the tap.

## What keeps it safe

- The address comes from `android.json` in this repository's releases, and only `https://` is accepted.
- The file has to match its SHA-256, and be this app with the expected `versionCode`.
- Android only replaces an app with one signed by the same key. A fork signs with its own, so it cannot
  install our APK over its own app: point `RELEASES` in `lib/app-update.ts` at the fork's releases.

## Where it is

| Part | File |
|---|---|
| When to look, what to say | `src/apps/client/lib/app-update.ts`, `components/UpdateCard.tsx` |
| Download, checks, install, the job | `src/apps/android/app/src/main/` (`AppUpdate.java` and beside it) |
| `android.json` | `scripts/app-release.mjs`, the `apk` job of the Release workflow |

**Trying it** without a release: serve a folder with `v<version>/android.json` and an APK, build a debug
app with `VITE_UPDATES_URL=http://10.0.2.2:<port>` (the emulator's name for this machine) and a lower
`-PforkliftVersionCode`, and run the API with `APP_BUILD=<version>`.
`adb shell cmd jobscheduler run -f io.github.effcamp.forklift.test 3466` runs the job without the wait.
