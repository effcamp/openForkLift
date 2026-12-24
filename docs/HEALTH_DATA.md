# Health data on your server

With **Send all Health Connect data to my server** on (Settings, Integrations, Health Connect), the phone
app copies everything Health Connect lets it read to your own server, with its history: heart rate, sleep,
steps, workouts, body measurements, food, cycle tracking and the rest. It is off until you turn it on, and
the permissions are asked for only then. This page says what is kept, how a script or an AI assistant can read
it, how the numbers of a day are made, and how to delete it.

## What is sent

- Every record type Health Connect 1.1 has, except the **route** of a workout (only that there is one) and
  **medical records**. You can leave out any type on Android's permission screen.
- The history before the last 30 days only with the extra permission *Access past data*.
- Only while the app is open: there is no background permission. The first upload goes on where it stopped
  the next time the app is open. After that, only what is new, changed or deleted is sent.
- To the server the app is paired with, for the account that was signed in when it was turned on.
- Turning it off stops the reading and the sending. What was sent stays on the server.

Nothing of it goes into the profile, the app's own backup and exports, usage counts or problem reports, and
the server never logs a value. An API token or an assistant reads it only when you turn on **Health data** or
**Cycle tracking** for that one (next section).

## Reading it

With a [scoped token](API_TOKENS.md) that holds **Health data**, for your own scripts, or with an
[assistant connected over MCP](MCP_REMOTE.md) that you gave it to. It can only be read, never changed.

- **Off until you tick it**, for each token and each assistant. Those you made before don't have it: make a new
  token, or connect the assistant again and set Health data to *See* on the page that opens. That page starts
  with it off, also when the assistant asks for it.
- **Health data** is all of it but cycle tracking, with its history, and also what the token cannot see
  elsewhere: weight from a scale app is here with *Body weight* off, food from a food app with *Nutrition* off.
- **Cycle tracking** has a tick of its own (periods, flow, ovulation tests, cervical mucus, basal temperature,
  sexual activity). Letting an assistant see your sleep and heart rate says nothing about wanting it to know
  that. Without the tick, answers say that the token does not hold it, never whether there is any.
- What an assistant reads goes to the company that runs it.

| Call | MCP tool | Answers |
|---|---|---|
| `tokenHealth.overview` | `get_health_overview` | What is there: each type with its unit, first and last record, counts, the days missing in between and the apps that wrote it |
| `tokenHealth.days` | `get_health_days` | One row per calendar day ([below](#the-numbers-of-a-day)). `from`, `to`; the last 30 days if left out, 400 at most, then `next` |
| `tokenHealth.day` | `get_health_day` | Everything about one `date`: its row, the sleep with its stages, heart rate by the hour |
| `tokenHealth.samples` | `get_health_samples` | Heart rate, speed, power, cadence or skin temperature in buckets of `bucketMinutes` (5 if left out, 60 at most; 0 for every reading): average, lowest, highest, how many |
| `tokenHealth.records` | `get_health_records` | The records of one type as an app wrote them, a page at a time with a `cursor` |
| `GET /api/health-records/export` | | Everything, or the types, range and app you name, as one streamed file |

A day is `YYYY-MM-DD`, and as `to` it is included. A time is `YYYY-MM-DDTHH:MM` in your profile's time zone, or
with an offset, and as `to` it is not included. Records and the export answer what *starts* in the range, so for a
night begin the evening before.

```sh
curl -G -H "Authorization: Bearer $TOKEN" https://gym.example.com/api/trpc/tokenHealth.days \
  --data-urlencode 'input={"from":"2026-05-01"}'
curl -G -H "Authorization: Bearer $TOKEN" https://gym.example.com/api/trpc/tokenHealth.samples \
  --data-urlencode 'input={"type":"HeartRate","from":"2026-06-03T22:00","to":"2026-06-04T08:00","bucketMinutes":5}'
curl -f --compressed -H "Authorization: Bearer $TOKEN" -o heart-rate.ndjson \
  'https://gym.example.com/api/health-records/export?type=HeartRate&from=2026-05-01&to=2026-07-31'
```

The export is NDJSON: one record a line, by type and then by time, with `id`, `type`, `app`, `start`, `end`,
`zoneOffsetSeconds`, `modified` and `data`. It holds no more than a page in the server's memory, so months are fine. Two
run at once. A download that breaks off half way ends in an error (`curl` says so), never as a short file that
looks whole. It is at the app's own address, not at the public one for `/mcp`.

An assistant's answer is at most about 30,000 characters. One that was cut says so and how to get the rest. A very
long note or list inside a record is shortened there; the calls and the export have all of it.

### The numbers of a day

What nobody measured is **missing, never 0**. The unit is in every name. Energy and sleep stages are a watch's
estimates: good for trends, not as exact amounts.

- **One app for each number.** Two apps that counted the same walk are never added up or averaged. For each type
  the app with records on the most days goes first, and on a day it has nothing the next one; ForkLift's own
  copies come last, and the energy it works out for a workout is not used at all: that is no measurement. `sources` says
  which app each number is from, `apps` in a row where that day differs. With `app` you choose the one that goes first.
- **Steps** are Health Connect's own total of the day (`StepsDaily`), which knows which apps overlap.
- **Sleep** belongs to the day you woke up, in the time zone it was slept in. Parts at most three hours apart are
  joined first: waking at 05:00 and sleeping again from 07:00 is one broken night (but a nap that ends after 15:00 is
  never part of the night before it). Then what ends after 15:00 or lasts
  under three hours is a nap (`napMinutes`), and the rest is the night. An app that knows no stages gives only the
  time asleep.
- **Energy, distance and the like** are added up; a record over midnight is split between the two days. Where
  `totalKcalMinutes` is well under 1440, `totalKcal` covers only that much of the day.
- **Average heart rate** is the mean of the day's readings. A watch reads more often during sport, which pulls it
  up. `nightHeartRateBpm` is the mean from 01:00 to 05:00, which shows more than the watch's own resting heart rate,
  a rounded number that hardly moves. **Resting heart rate, HRV, blood oxygen** and other single readings are the day's mean.
- **Weight, body fat** and the rest from a scale come from ForkLift's own log where it has the day and the token may see
  it: the weight with *Body weight* (the day's value as the app shows it), the rest with *Body measurements* as well (the
  day's first). So a weigh-in that ForkLift read from the scale itself counts, though Health Connect never had it. `sources`
  then says `io.github.effcamp.forklift`. Any other day, and for a token without those permissions, it is the first of
  the day in Health Connect. `app` still puts another app first, and `records` and the export are Health Connect's alone.
- **Workouts** count on the day they start. The same one from two apps is listed once.
- `partial` marks days that are not whole: the first one there is, and those from the last upload on. Leave them out
  of averages.
- Deleted records are left out. When an old and a new phone both sent the same span from the same app, it counts once.
  Single records and the export show both.
- A day is the one of each record's own time zone; where the app that wrote it did not say, your profile's.

## Heart rate zones

Stats has a card with the minutes in each heart rate zone, and a page behind it: twelve weeks or months, their days,
and the heart rate of one day as a graph. The app gets it with `health.heart` (the resting heart rate, and since when
there are readings), `health.heartDays` (the minutes of each day), `health.heartDay` (one day by the minute) and
`health.heartResting` (the resting heart rate of every day, for the line on the same page).
A finished workout has a graph of its own, from the phone or with `health.heartLine`.
**Only the owner's own session can call these**: no token and no assistant, not even one with Health data, which has the
calls above.

- **Three zones**: moderate, vigorous and peak. What lies under moderate is most of every day and says nothing: it has
  no name, no minutes and no bar, and is grey in the graph of a day. A brisk walk can have no minutes at all.
- **Where they begin**: at 40, 60 and 85 % of the way from the resting to the highest heart rate. The resting one is the
  middle of the days of the last year, so one bad night moves nothing, and the highest is 220 less the age, or typed in. The
  three limits can also be typed in as the watch's app has them, for the same minutes as there. Without an age or a
  resting heart rate the page asks; it guesses nothing. The limits count for every week, also those that are over.
- **A minute** counts by the average of its readings, rounded to whole beats. One without a reading is unknown: it counts
  nowhere, and the graph has a hole there. The page says how much of a week was measured, and draws one with less than half faint.
- **What isn't sent yet** isn't missing: days from the last upload on say so, and a week counts as measured only up to then.
- **Lifting, other activities and the rest of the day** are counted apart, never as one total: lifting raises the heart
  rate more than the same effort in cardio does. Lifting is every minute of a workout logged in ForkLift, unless all
  that was done in it was cardio, and of what another app saved as strength training, weightlifting or calisthenics.
  Each minute counts once, so a watch's own session beside a logged workout adds nothing.
- **One app for each day**, by the rule above: the one with records on the most days, and where it has nothing the next.
- A day is the one of the records' own time zone, also when the clocks change or a flight crosses midnight.
- **Over a finished workout** the line has a point every ten seconds, so that a set shows; more than 100 minutes get fewer
  points. The sets are marked: each ends when it was ticked and lasts as long as its reps, seconds or minutes take, the
  same stretch its own average and highest are worked out from (`src/apps/client/lib/heart-rate.ts`). Of sets ticked in one
  go afterwards only the first has a mark, since the others don't say when they were done. A pause is in the line, for workouts finished
  since they keep how long they stood paused (`pausedMs`).
- **The phone draws a workout from its own Health Connect** where the app may read heart rate there: that works before
  anything is sent and without a connection, and nothing of it is kept or sent. Where the phone has nothing, as for a
  workout from before it was new, and in a browser, the server's readings are used. Of two apps the phone takes the one with
  more readings, the server the one that goes first for a day.
- **The resting heart rate over months** has a dot for each day and a line, the average of the days measured in
  the week up to it, from three of them on. A day without one is left out, and after more than three in a row without one the line begins anew. Two
  apps work it out in ways of their own, so none of their days are averaged together: each has its own line, the one
  before the last fainter. The scale shows twelve beats at least, so that one or two are no cliff.
- **Without a connection** the phone shows what it read last, with its date: the resting heart rate, the last year of days, the last few graphs and the
  workouts looked at last, as far as they came from the server, are kept in a file of the app (`forklift-heart.json`, which Android's backups leave out), for this account, until it signs out. A
  browser keeps nothing, and the web server's access log has no query strings, where the limits would be. Only the typed limits or
  highest heart rate are in the profile, where no token reads them.

The rules are in `src/packages/core/heart-zones.ts`, the server's part in `src/services/api/health-heart.ts`.

## The table

`health.records` in Postgres, one row for each Health Connect record, as it came:

| Column | |
|---|---|
| `user_id`, `hc_id` | The key. `hc_id` is Health Connect's own id |
| `type` | `HeartRate`, `SleepSession`, `Weight`, ...: Health Connect's class without `Record` |
| `origin` | The package name of the app that wrote it. ForkLift's own records are here too, as `io.github.effcamp.forklift` |
| `start_at`, `end_at` | `end_at` is empty for a single measurement |
| `zone_offset` | Seconds east of UTC at the start, when the app that wrote it said so |
| `data` | The values. The unit is in the name (`kg`, `bpm`, `kcal`, `meters`); heart rate, speed, power and cadence are `samples`, a list of `[ms since 1970, value]`. Nutrients are in grams. A sleep stage or an exercise type is Health Connect's number for it |
| `modified_at` | When it last changed in Health Connect |
| `deleted_at` | When the server heard that it was deleted on the phone. The row stays; leave these out when you read |
| `source` | Which installation of the app sent it (a random id) |
| `readings` | Worked out by Postgres from `data`: how many samples, their sum, the lowest and the highest. Empty for a record without samples |
| `received_at` | When this version of it arrived |

Two apps can write the same walk or the same night. All of them are kept, so adding up `Steps` counts some
twice: for a day's steps read the type `StepsDaily`, the total as Health Connect works it out. Each
installation of the app has its own row for a day, so after reinstalling, or with a new phone, take the newest:

```sql
select distinct on (data->>'day') data->>'day' as day, data->>'count' as steps
from health.records where type = 'StepsDaily' and deleted_at is null
order by data->>'day', modified_at desc;
```

For anything else, pick an `origin`. The rules above do both for you.

`health.cursors` holds how far each phone got with each type. The server writes it together with the
records, so a batch that is sent twice changes nothing, and a server put back from a backup gets what it lost.

## Looking at the table

In the server's folder, records of each type by month:

```sh
docker compose exec -T db psql -U forklift -d forklift <<'SQL'
select type, to_char(start_at, 'YYYY-MM') as month, count(*) as records,
       sum(jsonb_array_length(data->'samples')) as samples
from health.records where deleted_at is null
group by 1, 2 order by 1, 2;
SQL
```

How much room it takes: `select pg_size_pretty(pg_total_relation_size('health.records'));`. There is no
time limit on what is kept.

## Backups, and deleting it

The table is part of the Postgres dump ([SELF_HOSTING.md](SELF_HOSTING.md#backups)), so your server's
backups hold health data, unencrypted unless you encrypt them.

To delete everything, turn the switch off first (or the phone goes on adding to it), then:

```sql
truncate health.records, health.cursors;
```

Turned on again, the phone sends everything it still has. Older dumps keep their copy until you delete them.

## Known limits

- Health Connect remembers changes for about 30 days. After four weeks without a change being sent or the app
  opened, the history is read again: nothing still on the phone is missed or doubled, but what was deleted
  there meanwhile is not marked.
- **Health Connect can delete old data by itself** (its settings, *Auto-delete*, off unless you turned it on).
  To ForkLift that looks like any other deletion: the rows stay, with `deleted_at` set. If you use it, don't
  leave those rows out when you read old months.
- A record Health Connect holds but its own library won't read (such as a step count that starts and ends in
  the same millisecond) is left out and counted on the settings page. That needs Android 14; before it, the
  history of that type older than such a record is not sent. One the server refuses is left out and counted too; when it refuses all of a page, nothing is skipped and the page is tried again next time.
- Health Connect's step total leaves out apps that are not among its data sources for activity, and is worked out
  again only for days whose steps change.
- A deleted `Steps` record has the totals of the last 30 days worked out again, not those before.
- A new phone has its own source. Its Health Connect may give the same records other ids, for example after
  the app that wrote them wrote them again, and then they are in the table twice, with different `source`s.

## Limits of a call

`health.upload` (`src/services/api/trpc/schemas.ts`) takes at most 500 records and 5000 deleted ids, in a body of
at most 5 MB, unpacked. Only the owner, signed in, can call it; a scoped token cannot. The app's side is
`src/apps/client/lib/health-upload.ts`, the record types are in `HealthExport.java`, the server's rules in
`src/packages/db/health.ts`.

Reading: 400 days, 5000 buckets or readings, or 500 records in one call, with where to go on in `next`. Two reads
run at a time, so that syncing never waits long for a database connection, twenty more wait, and past that the answer is 503
(`busy`). One that takes over 90 seconds is stopped (503, `too-long`). The queries are in `src/packages/db/health-read.ts`, the rules of a day in
`src/services/api/health-days.ts`, the types and which of them are cycle tracking in
`src/packages/db/health-types.ts`. A new type in `HealthExport.java` needs a line there before it can be read.
On made-up data with 6.3 million heart rate samples in 1.6 million records and two processor cores: 30 days in under a
second, 365 days in 10 seconds, one day in 0.1, a night of heart rate in 25 milliseconds.

The minutes in the zones are counted when they are asked for, without a summary table. On a made-up year with a reading every
two seconds (15.8 million in 3.9 million records, 1.7 GB, two processor cores, on a busy machine) a day took 0.3 seconds, a month 1.7
and a whole year 23. The app asks a month at a time, the newest first, and for a month that is over again after six hours at the
earliest. Which app goes first takes 8 seconds over that year, so the server keeps the answer for an hour; with one app it isn't asked.
