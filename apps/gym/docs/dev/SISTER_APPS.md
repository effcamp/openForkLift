# Sister apps: openRunning, and activities

Upstream openGym had two sister apps, **openNutrition** and **openRunning**, linked read-only over
HTTP. In ForkLift food is part of the app (root FEATURES.md §11): the openNutrition link, its
Integrations card and its report and month-story sections are gone, and today's food shows on Home
from the app's own diary (`frontend/src/components/FoodHome.tsx`). What is left here is
**openRunning** (runs and rides, planned, working name) and the activities it would feed:
`frontend/src/lib/activities.ts` (runs and other sport, from any source).

| | Where in openGym | Off by default | Network |
|---|---|---|---|
| Runs and matches from Apple Health / Health Connect | Settings → Integrations → Apple Health / Health Connect → "Runs, rides and matches from other apps" | yes | no (on the phone) |
| Sport in the week streak | Settings → Look & Home → "Sport counts for the streak" | yes | no |
| Sport in the recovery map | Stats → Muscles, Home recovery hint | on whenever there are activities (`S.activityRecovery === false` turns it off) | no |
| Sport days from imports | Settings → Data → Import (Apple Health export.xml workouts; Hevy / Strong sessions that were only sport) | the import itself is the opt-in | no |
| Sport in the calendar and History | Stats → calendar (blue dot), History rows, a day's sheet ("Log an activity") | shows whatever came in | no |

**openGym Offline** (the Android flavour without the INTERNET permission, `lib/build-caps.js`):
the health-store read and imports work offline.

## openRunning → openGym (planned)

openRunning does not exist yet. Until it does, runs, rides and matches reach openGym through the
phone's health store (any app that writes workouts there: Strava, Garmin, Apple Workout, Runna,
Polar, Zepp) and through imports. When openRunning is built, it can feed the same activities
directly, with this contract. Its concept (`openStride`, KONZEPT.md) plans one account and one
server for all three apps; the pairing below is the fallback for two different servers or a
phone without one.

### Pairing

A code redeemed for a token, scope `activities:read`:

- `POST /run/api/v1/integration/pair/redeem { code, app: 'opengym', scopes: ['activities:read'] }`
  → `{ token: 'or_…', scopes }`.
- On a shared server with a shared login, no pairing: openGym reads with its own session once the
  user allowed it in openRunning's settings (consent stays explicit and revocable).

### What openGym reads

```http
GET /run/api/v1/integration/activities?since=<cursor>
Authorization: Bearer or_…
```

```json
{
  "schema": "openrunning.activities.v1",
  "cursor": "opaque, for the next call",
  "activities": [
    { "id": "uuid", "start": "2026-11-05T06:30:00Z", "end": "2026-11-05T07:12:00Z",
      "sport": "run", "title": "Morning loop", "km": 8.1, "elevationM": 85,
      "load": { "trimp": 72 }, "muscles": { "calves": 0.8, "quadriceps": 0.6 },
      "deleted": false }
  ]
}
```

- `sport` uses openGym's names above (`run`, `ride`, …); anything else is `other`.
- `load.trimp` (optional) scales the recovery load instead of the minutes; `muscles` (optional)
  overrides openGym's own `SPORT_LOAD` for that activity.
- `deleted: true` removes it in openGym too (stamped, so it stays gone).
- No GPS track, no heart-rate stream, no photos: openGym needs the day, the time and the effort.
- openGym stores each as an activity with `src: 'or'` and the id `or<uuid>`. When the same
  session also arrives through the health store, openRunning's copy wins (openRunning writes
  `clientRecordId` / `HKMetadataKeySyncIdentifier` = `openrunning-<uuid>` so openGym can match it).

### Deep links

openGym opens an activity in openRunning with `https://opengym.ch/r/a/<id>` (KONZEPT.md 7.2);
without the app installed, the link goes to the web version of the instance.

### openGym → openRunning

Out of openGym's scope here: openRunning reads strength days the way openNutrition does today
(an openGym pairing code, `POST /api/pair/redeem`, then `/api/data`), better with a scoped
`ogt_` token (`docs/API_TOKENS.md`, category `workouts`, read only).
