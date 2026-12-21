# Health data on your server

With **Send all Health Connect data to my server** on (Settings, Integrations, Health Connect), the phone
app copies everything Health Connect lets it read to your own server, with its history: heart rate, sleep,
steps, workouts, body measurements, food, cycle tracking and the rest. It is off until you turn it on, and
the permissions are asked for only then. This page says what is kept, how to look at it and how to delete it.

## What is sent

- Every record type Health Connect 1.1 has, except the **route** of a workout (only that there is one) and
  **medical records**. You can leave out any type on Android's permission screen.
- The history before the last 30 days only with the extra permission *Access past data*.
- Only while the app is open: there is no background permission. The first upload goes on where it stopped
  the next time the app is open. After that, only what is new, changed or deleted is sent.
- To the server the app is paired with, for the account that was signed in when it was turned on.
- Turning it off stops the reading and the sending. What was sent stays on the server.

Nothing of it goes into the profile, the app's own backup and exports, usage counts, problem reports, the
API tokens or the MCP server, and the server never logs a value.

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
| `received_at` | When this version of it arrived |

Two apps can write the same walk or the same night. All of them are kept, so adding up `Steps` counts some
twice: for a day's steps read the type `StepsDaily`, the total as Health Connect works it out. Each
installation of the app has its own row for a day, so after reinstalling, or with a new phone, take the newest:

```sql
select distinct on (data->>'day') data->>'day' as day, data->>'count' as steps
from health.records where type = 'StepsDaily' and deleted_at is null
order by data->>'day', modified_at desc;
```

For anything else, pick an `origin`.

`health.cursors` holds how far each phone got with each type. The server writes it together with the
records, so a batch that is sent twice changes nothing, and a server put back from a backup gets what it lost.

## Looking at it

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
