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
  and activity data you allow and writes your finished workouts. Sleep, resting heart rate and steps
  read this way stay on the phone; weigh-ins, activities and a workout's heart rate become part of your
  profile on your own server.
- **All Health Connect data, only if you turn that on.** A switch of its own sends a copy of everything you
  allow, with its history, to your own server and nowhere else. It stays there when you turn the switch
  off, until you delete it ([docs/HEALTH_DATA.md](docs/HEALTH_DATA.md)).
- **Your scale over Bluetooth** (Android 12 and later), only if you turn it on. The app then asks for *nearby
  devices*, never for your location, and listens for the one scale you picked while it is on the screen. This
  is a try-out: a weigh-in is shown and forgotten. It is not saved, not synced and not sent. Which scale is yours
  and the unit it shows stay on the phone. *Copy details* puts the last connection, with its weights, on your clipboard and nowhere else.
- **Who can read that health data.** You, and a program or AI assistant you turn it on for: *Health data* is off
  for every API token and every connected assistant until you tick it, and *Cycle tracking* is a tick of its
  own. They can read it, not change it. What an AI assistant reads goes to the company that runs the assistant.
- **What leaves your server or phone, and only when you use it:** an online food lookup (the
  barcode or search words go to Open Food Facts) and a backup to a WebDAV server you set up.
- **App updates** (the APK from GitHub). The app asks your server which version it runs and downloads
  the matching app from this project's GitHub releases. GitHub sees your phone's address, as with
  any download. Nothing about you is sent along.
- **Problem reports.** Only when you send one: your note, a picture of the screen unless you leave it
  out, the last screens and taps, errors, versions and your phone's model go to your own server.
  They stay there unless whoever runs it set up GitHub for reports: then each one becomes an issue there,
  public if the repository is. The app says which before you send.
- **Leave any time.** Export everything from Settings and delete it from your server; for the health data,
  [docs/HEALTH_DATA.md](docs/HEALTH_DATA.md) says how.
