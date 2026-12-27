# Privacy

ForkLift is self-hosted. There is no ForkLift cloud, and the project never receives your data.

- **No telemetry.** The app and its services send no analytics, crash reports or usage data to
  anyone, the project included.
- **Usage counts, only if you turn them on.** With `USAGE_STATS` set on your server, the app counts
  which of its screens and buttons you use, by day, and sends the counts to that server and nowhere
  else. They hold no food, workout or text of yours ([docs/USAGE_STATS.md](docs/USAGE_STATS.md)).
- **Your server, your data.** Your workouts, routines, food diary, body data and settings are stored
  on the server you run and pair the app with. Whoever runs that server looks after them.
- **Health Connect** (Android). Only after you switch it on, the app reads the body, sleep, heart
  and activity data you allow and writes your finished workouts. Sleep, resting heart rate, heart rate variability and
  steps read this way stay on the phone, with one exception: if you fill in the daily check-in, that night's hours of
  sleep are saved with your answers, also when the watch sends them later. Weigh-ins, body composition, activities and a workout's heart rate become part of
  your profile on your own server, and so does the check-in.
- **All Health Connect data, only if you turn that on.** A switch of its own sends a copy of everything you
  allow, with its history, to your own server and nowhere else. It stays there when you turn the switch
  off, until you delete it ([docs/HEALTH_DATA.md](docs/HEALTH_DATA.md)).
- **Your scale over Bluetooth** (Android 12 and later), only if you turn it on. The app then asks for *nearby
  devices*, never for your location, and listens for the one scale you picked while it is on the screen.
  - **Saved**: the weight, its time, the body's resistance the scale measured, and what the app works out from them (body
    fat, water, muscle, bone, lean mass, resting energy). A weight that may be somebody else's is saved only after you say it is yours.
  - **Where it goes**: into your log on the phone and, like the rest of your log, to your own server. ForkLift sends it nowhere else.
    Undo, or deleting the weigh-in, removes its values; the log keeps its time and weight, so that no copy of it comes back.
  - **Stays on the phone**: which scale is yours and the unit it shows. *Copy details* puts the last connection,
    with its weights, on your clipboard and nowhere else.
  - **openScale's history**, only if you bring it in: the app reads the weigh-ins of the person you pick from openScale on
    the same phone, and saves them like the scale's own. It never changes anything in openScale.
- **A measuring tape over Bluetooth** (Android 12 and later), only when you tap *Use a Bluetooth tape* in a round of body measurements, and
  only for that round. It asks for *nearby devices* like the scale. The lengths you take are saved like typed ones, and nothing
  about the tape is kept. *Copy the tape's details* puts its messages, with the lengths and without the tape's address, on your clipboard and nowhere else.
- **Who can read that health data.** You, and a program or AI assistant you turn it on for: *Health data* is off
  for every API token and every connected assistant until you tick it, and *Cycle tracking* is a tick of its
  own. They can read it, not change it. What became part of your profile goes with the profile instead: weigh-ins with
  *Body weight*, the scale's values with that and *Body measurements*, activities and a workout's heart rate with
  *Workouts*. Each of those you can also let them change. What an AI assistant reads goes to the company that runs the assistant.
- **What else leaves your server or phone, and only when you use it:**
  - an online food lookup: your server sends the barcode or the search words to Open Food Facts, or the words to the
    USDA's food database if whoever runs the server turned that on;
  - an online supplement search: your server sends the words to the NIH's supplement label database;
  - a recipe from a link: your server opens that page;
  - looking an exercise up on the web: your browser opens a Google search for its name;
  - notifications in a browser: they pass through the push service of that browser's maker, encrypted.
- **Android's own backup.** If backup is on in your phone's settings, Android keeps a copy of the app's data, your
  log included, usually in your Google account, as it does for other apps. Your sign-in, your scale, the app's own file of what it
  read from Health Connect, and the photos and videos of your exercises are left out.
- **App updates** (the APK from GitHub). The app asks your server which version it runs and downloads
  the matching app from this project's GitHub releases. GitHub sees your phone's address, as with
  any download. Nothing about you is sent along.
- **Problem reports.** Only when you send one: your note, a picture of the screen unless you leave it
  out, the last screens and taps, errors, versions and your phone's model go to your own server.
  They stay there unless whoever runs it set up GitHub for reports: then each one becomes an issue there,
  public if the repository is. The app says which before you send.
- **Leave any time.** Export your data from Settings and delete it from your server; for the health data,
  which that export leaves out, [docs/HEALTH_DATA.md](docs/HEALTH_DATA.md) says how.
