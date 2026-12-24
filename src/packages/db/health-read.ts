/* Reading health.records back (docs/HEALTH_DATA.md): the queries behind the token's `tokenHealth.*`
   calls and the export (services/api/health-data.ts, which decides who may ask and shapes the answer).

   Every query names the user and the types it may see. A record deleted on the phone is left out. `data`
   holds what a phone sent, so a value counts only when it is a number: a cast that fails would quote the
   value in Postgres's own log.

   A record's day is the calendar day where it was recorded: its own `zone_offset`, or the profile's zone
   when the app that wrote it did not say. Days travel as numbers (days since 1970-01-01), instants as ms. */
import type postgres from 'postgres'
import type { Db } from './index.ts'
import { FORKLIFT, HEALTH_TYPES } from './health-types.ts'

type Sql = postgres.TransactionSql
/** Whose records, and the zone for those that do not say theirs. */
export interface HealthWho {
  user: string
  zone: string
}
/** From `from` up to, not including, `to`. */
export interface HealthSpan {
  from: number
  to: number
}
export interface HealthDays {
  /** First and last day, both included. */
  first: number
  last: number
}

// Days here are counted from 1970 in UTC, where each is this long; this package has no @forklift/core.
// oxlint-disable-next-line forklift/no-hand-made-days
const DAY = 86_400_000
// How far before a range a record that reaches into it may start: the index is on the start.
const LONGEST = 7 * DAY
// Days are local and offsets go up to 18 hours either way.
const ZONES = 18 * 3_600_000
/** A read that runs longer than this is stopped, so that a wide range cannot keep the database busy. */
const STOP_AFTER_MS = 90_000
// Beyond this a number is nonsense, and adding it up can go past what a double holds. Also in readings_of (migration 0007).
const SANE = 1e15

const iso = (ms: number): string => new Date(ms).toISOString()

/** Runs `fn` in one read-only transaction: every number in an answer is of the same moment. Past `stopAfter`
    ms Postgres ends it (57014 for one statement, 25P04 for all of them together). */
export const readHealth = <T>(db: Db, fn: (sql: Sql) => Promise<T>, stopAfter = STOP_AFTER_MS): Promise<T> =>
  db.$client.begin('isolation level repeatable read read only', async sql => {
    // Compiling these queries takes longer than it saves, and a year's records are sorted in memory, not on disk.
    await sql`select set_config('statement_timeout', ${String(stopAfter)}, true),
      set_config('transaction_timeout', ${String(stopAfter)}, true), set_config('jit', 'off', true),
      set_config('work_mem', '64MB', true)`
    return fn(sql)
  }) as Promise<T>

/** Seconds east of UTC at the record's start. */
const offset = (sql: Sql, zone: string) => {
  // Postgres reads '+03:00' as three hours west, so a zone that is an offset goes in as seconds.
  const [, sign, h, m] = /^([+-])(\d{2}):?(\d{2})$/.exec(zone) ?? []
  if (sign) return sql`coalesce(r.zone_offset, ${(sign === '-' ? -1 : 1) * (Number(h) * 3600 + Number(m) * 60)}::int)`
  return sql`coalesce(r.zone_offset,
    extract(epoch from (r.start_at at time zone ${zone}) - (r.start_at at time zone 'UTC'))::int)`
}
const ms = (sql: Sql, at: postgres.Fragment) => sql`(extract(epoch from ${at}) * 1000)::float8`

/* ---------------------------------------------------------------- overview ---- */

/** One day of one app's records of a type. */
export interface HealthTypeDay {
  type: string
  origin: string
  day: number
  records: number
  deleted: number
  start: number | null
  end: number | null
}
/** What is there: how many records of each type, by app and day. A night counts for the day it ends on. */
export const healthTypeDays = (sql: Sql, { user, zone }: HealthWho, types: readonly string[]) => sql<HealthTypeDay[]>`
  select type, origin, floor((extract(epoch from at) + zone) / 86400)::int as day,
    (count(*) filter (where live))::int as records, (count(*) filter (where not live))::int as deleted,
    ${ms(sql, sql`min(start_at) filter (where live)`)} as start, ${ms(sql, sql`max(last_at) filter (where live)`)} as end
  from (
    select r.type, r.origin, r.start_at, coalesce(r.end_at, r.start_at) as last_at, r.deleted_at is null as live,
      case when r.type = 'SleepSession' then coalesce(r.end_at, r.start_at) else r.start_at end as at,
      ${offset(sql, zone)} as zone
    from health.records r where r.user_id = ${user} and r.type = any(${types as string[]})) x
  group by 1, 2, 3 order by 1, 2, 3`

/** When a phone last sent something, and how many installations of the app have. */
export async function healthUploads(sql: Sql, user: string): Promise<{ last: number | null; phones: number }> {
  const [row] = await sql<{ last: number | null; phones: number }[]>`
    select ${ms(sql, sql`max(updated_at)`)} as last, count(distinct source)::int as phones
    from health.cursors where user_id = ${user}`
  return row ?? { last: null, phones: 0 }
}

/** For each type the apps that wrote it, the one to read first: the most days, ForkLift's own copies last. */
export async function healthApps(
  sql: Sql,
  { user, zone }: HealthWho,
  types: readonly string[]
): Promise<Map<string, string[]>> {
  const rows = types.length
    ? await sql<{ type: string; origin: string }[]>`
        select type, origin from (
          select r.type, r.origin, floor((extract(epoch from r.start_at) + ${offset(sql, zone)}) / 86400) as day
          from health.records r
          where r.user_id = ${user} and r.type = any(${types as string[]}) and r.deleted_at is null) x
        group by 1, 2 order by type, origin = ${FORKLIFT}, count(distinct day) desc, count(*) desc, origin`
    : []
  const by = new Map<string, string[]>()
  for (const r of rows) by.set(r.type, [...(by.get(r.type) ?? []), r.origin])
  return by
}

/* ----------------------------------------------------------------- records ---- */

export interface HealthRow {
  id: string
  type: string
  origin: string
  start: number
  end: number | null
  zone: number | null
  modified: number
  data: Record<string, unknown>
}
export interface HealthPageAsked extends HealthSpan {
  user: string
  type: string
  origin?: string | undefined
  /** The last record of the page before. */
  after?: { start: number; id: string } | undefined
  /** At most this many records, and this much of their `data` in characters (one record at least). */
  limit: number
  size: number
}
/** Records that start in the span, oldest first, and whether there are more. */
export async function healthPage(sql: Sql, a: HealthPageAsked): Promise<{ rows: HealthRow[]; more: boolean }> {
  const rows = await sql<(HealthRow & { found: number })[]>`
    select * from (
      select x.*, row_number() over w as n, (count(*) over ())::int as found, sum(length(data::text)) over w as size
      from (
        select r.hc_id as id, r.type, r.origin, ${ms(sql, sql`r.start_at`)} as start, ${ms(sql, sql`r.end_at`)} as end,
          r.zone_offset as zone, ${ms(sql, sql`r.modified_at`)} as modified, r.data, r.start_at
        from health.records r
        where r.user_id = ${a.user} and r.type = ${a.type} and r.deleted_at is null
          and r.start_at >= ${iso(a.from)} and r.start_at < ${iso(a.to)}
          ${a.origin === undefined ? sql`` : sql`and r.origin = ${a.origin}`}
          ${a.after ? sql`and (r.start_at, r.hc_id) > (${iso(a.after.start)}, ${a.after.id})` : sql``}
        order by r.start_at, r.hc_id limit ${a.limit + 1}) x
      window w as (order by start_at, id rows unbounded preceding)) y
    where n = 1 or (n <= ${a.limit} and size <= ${a.size}) order by n`
  return {
    rows: rows.map(({ id, type, origin, start, end, zone, modified, data }) => ({
      id,
      type,
      origin,
      start,
      end,
      zone,
      modified,
      data
    })),
    more: rows.length < (rows[0]?.found ?? 0)
  }
}

/* ----------------------------------------------------------------- samples ---- */

export interface HealthSamplesAsked extends HealthSpan {
  user: string
  type: string
  origin: string
  /** healthUploads says how many. */
  phones: number
  /** The width of a bucket in ms, or 0 for every sample. */
  bucket: number
  /** How far the clocks the buckets go by are from UTC, in ms. */
  offset?: number
  limit: number
}
/** A bucket, or one sample (then `average`, `min` and `max` are its value). */
export interface HealthSample {
  at: number
  average: number
  min: number
  max: number
  count: number
}

/** The apps with a record of `type` that touches the span. */
export async function healthAppsIn(sql: Sql, user: string, type: string, s: HealthSpan): Promise<string[]> {
  const rows = await sql<{ origin: string }[]>`
    select distinct r.origin from health.records r
    where r.user_id = ${user} and r.type = ${type} and r.deleted_at is null and ${touches(sql, s)} order by 1`
  return rows.map(r => r.origin)
}
const touches = (sql: Sql, { from, to }: HealthSpan) => sql`(r.start_at >= ${iso(from - LONGEST)}
  and r.start_at < ${iso(to)} and coalesce(r.end_at, r.start_at) >= ${iso(from)})`

/** A number out of `data`, or null for anything else and for nonsense. */
const sane = (sql: Sql, value: postgres.Fragment) => sql`case jsonb_typeof(${value}) when 'number' then
  case when abs((${value})::float8) < ${SANE}::float8 then (${value})::float8 end end`

// The readings of a record as [ms, value] pairs, whatever a phone sent in their place left out.
const readings = (sql: Sql, key: string) => sql`
  cross join lateral jsonb_array_elements(
    case jsonb_typeof(r.data->${key}) when 'array' then r.data->${key} else '[]'::jsonb end) e(pair)
  cross join lateral (select
    ${sane(sql, sql`e.pair->0`)} as at, ${sane(sql, sql`e.pair->1`)} as v offset 0) s`

/** One app's samples in the span, oldest first, and where to go on when there are more. A long span is
    read a window at a time, so that the first page of a year does not unpack the year. */
export async function healthSamples(
  sql: Sql,
  a: HealthSamplesAsked
): Promise<{ rows: HealthSample[]; next: number | null }> {
  const key = HEALTH_TYPES[a.type]?.samples?.key
  if (!key) return { rows: [], next: null }
  // Where the first record at or after `from` starts, or `from` when one is running then. One that ends right at
  // `from` can still have its last reading there.
  const begins = async (from: number): Promise<number | null> => {
    const [r] = await sql<{ start: number }[]>`
      select ${ms(sql, sql`r.start_at`)} as start from health.records r
      where r.user_id = ${a.user} and r.type = ${a.type} and r.origin = ${a.origin} and r.deleted_at is null
        and ${touches(sql, { from, to: a.to })}
        and (r.end_at > ${iso(from)} or r.start_at >= ${iso(from)} or exists (
          select 1 from (select r.data) r ${readings(sql, key)} where s.at >= ${from}))
      order by r.start_at limit 1`
    return r ? Math.max(from, Math.floor(r.start)) : null
  }
  const off = a.offset ?? 0
  const start = (at: number) => (a.bucket ? Math.floor((at + off) / a.bucket) * a.bucket - off : at)
  let from = await begins(a.from)
  while (from !== null) {
    const to = Math.min(a.to, start(from) + (a.bucket ? a.bucket * a.limit : DAY))
    const at = a.bucket
      ? sql`floor((s.at + ${off}::float8) / ${a.bucket}::float8) * ${a.bucket}::float8 - ${off}::float8`
      : sql`s.at`
    const rows = await sql<HealthSample[]>`
      select ${at} as at, avg(s.v)::float8 as average, min(s.v) as min, max(s.v) as max, count(*)::int as count
      from (
        select r.data, ${once(sql, a.phones)} as counts from health.records r
        where r.user_id = ${a.user} and r.type = ${a.type} and r.origin = ${a.origin} and r.deleted_at is null
          and ${touches(sql, { from, to })}) r ${readings(sql, key)}
      where r.counts and s.at >= ${from} and s.at < ${to} and s.v is not null
      group by 1 order by 1 limit ${a.limit + 1}`
    const over = rows[a.limit]
    if (over) return { rows: rows.slice(0, a.limit), next: over.at }
    from = to < a.to ? await begins(to) : null
    if (rows.length) return { rows: [...rows], next: from }
  }
  return { rows: [], next: null }
}

/* -------------------------------------------------------------------- days ---- */

/** A number of one day from one app. */
export interface HealthDayValue {
  metric: string
  type: string
  origin: string
  day: number
  value: number
}
/** Which number to take: `path` into `data`, such as ['grams', 'protein']. */
export interface HealthMetric {
  metric: string
  type: string
  path: readonly string[]
}

const within = (sql: Sql, { first, last }: HealthDays) => sql`(r.start_at >= ${iso(first * DAY - ZONES - LONGEST)}
  and r.start_at < ${iso((last + 1) * DAY + ZONES)}
  and coalesce(r.end_at, r.start_at) >= ${iso(first * DAY - ZONES)})`

// A new phone can hold the old one's records under new ids. Of the same span by the same app from two
// installations, only what the later one sent counts; two records of one installation both do.
const once = (sql: Sql, phones: number) =>
  phones > 1
    ? sql`r.source = first_value(r.source) over (
        partition by r.type, r.origin, r.start_at, r.end_at order by r.received_at desc, r.hc_id)`
    : sql`true`

const metricList = (sql: Sql, metrics: readonly HealthMetric[]) =>
  sql`jsonb_to_recordset(${JSON.stringify(metrics)}::text::jsonb) as m(metric text, type text, path text[])`
const typesOf = (metrics: readonly { type: string }[]) => [...new Set(metrics.map(m => m.type))]

/** Sums by day, app by app. A record over midnight is shared out by time. `minutes` is how much of the
    day the records cover. */
export const healthDaySums = (
  sql: Sql,
  { user, zone }: HealthWho,
  days: HealthDays,
  phones: number,
  metrics: readonly HealthMetric[]
) => sql<(HealthDayValue & { minutes: number })[]>`
  with r as not materialized (
    select metric, type, origin, v, a, b, floor(a / 86400000)::int as da,
      -- The end is not part of the record: one that stops at midnight is all in the day before.
      greatest(floor(a / 86400000), ceil(b / 86400000) - 1)::int as db
    from (
      select m.metric, r.type, r.origin, ${once(sql, phones)} as counts,
        ${sane(sql, sql`r.data #> m.path`)} as v,
        (extract(epoch from r.start_at)::float8 + ${offset(sql, zone)}) * 1000 as a,
        (extract(epoch from coalesce(r.end_at, r.start_at))::float8 + ${offset(sql, zone)}) * 1000 as b
      from health.records r join ${metricList(sql, metrics)} on m.type = r.type
      where r.user_id = ${user} and r.type = any(${typesOf(metrics)}) and r.deleted_at is null and ${within(sql, days)}
      ) r
    where counts and v is not null)
  select metric, type, origin, day, sum(value) as value, sum(minutes) as minutes
  from (
    -- Nearly every record: within one day, summed as it is.
    select metric, type, origin, da as day, sum(v) as value, sum(greatest(b - a, 0)) / 60000 as minutes
    from r where da = db group by 1, 2, 3, 4
    union all
    select metric, type, origin, day, v * here / (b - a), here / 60000
    from r cross join lateral generate_series(da, db) as day
      cross join lateral (select least(b, (day + 1) * 86400000::float8) - greatest(a, day * 86400000::float8) as here) h
    where da < db) x
  where day between ${days.first} and ${days.last}
  group by 1, 2, 3, 4`

/** The day's average, and its first reading. */
export const healthDayReadings = (
  sql: Sql,
  { user, zone }: HealthWho,
  days: HealthDays,
  phones: number,
  metrics: readonly HealthMetric[]
) => sql<(HealthDayValue & { first: number })[]>`
  select metric, type, origin, day, avg(v)::float8 as value, (array_agg(v order by start_at))[1] as first
  from (
  select m.metric, x.type, x.origin, x.day, x.start_at, ${sane(sql, sql`x.data #> m.path`)} as v
  from (
    select r.type, r.origin, r.data, r.start_at, ${once(sql, phones)} as counts,
      floor((extract(epoch from r.start_at) + ${offset(sql, zone)}) / 86400)::int as day
    from health.records r
    where r.user_id = ${user} and r.type = any(${typesOf(metrics)}) and r.deleted_at is null and ${within(sql, days)}) x
  join ${metricList(sql, metrics)} on m.type = x.type
  where x.counts and x.day between ${days.first} and ${days.last}) y
  where v is not null
  group by 1, 2, 3, 4`

/** The day's samples of a type: average, lowest and highest. From each record's own summary (`readings`,
    schema.ts); only one that runs over midnight is taken apart. */
export const healthDaySamples = (
  sql: Sql,
  { user, zone }: HealthWho,
  days: HealthDays,
  phones: number,
  type: string
) => {
  const key = HEALTH_TYPES[type]?.samples?.key ?? 'samples'
  return sql<{ origin: string; day: number; average: number; min: number; max: number; count: number }[]>`
  with r as not materialized (
    select r.*, floor((extract(epoch from r.start_at) + r.zone) / 86400)::int as da,
      floor((extract(epoch from coalesce(r.end_at, r.start_at)) + r.zone) / 86400)::int as db
    from (
      select r.origin, r.start_at, r.end_at, r.readings, r.data, ${offset(sql, zone)} as zone,
        ${once(sql, phones)} as counts
      from health.records r
      where r.user_id = ${user} and r.type = ${type} and r.deleted_at is null and r.readings is not null
        and ${within(sql, days)}) r where counts)
  select origin, day, sum(total) / sum(count) as average, min(min) as min, max(max) as max, sum(count)::int as count
  from (
    select r.origin, r.da as day, r.readings[1] as count, r.readings[2] as total, r.readings[3] as min,
      r.readings[4] as max
    from r where r.da = r.db
    union all
    select r.origin, floor((s.at / 1000 + r.zone) / 86400)::int, 1, s.v, s.v, s.v
    from r ${readings(sql, key)}
    where r.da <> r.db and s.at is not null and s.v is not null) x
  where day between ${days.first} and ${days.last}
  group by 1, 2`
}

/** Heart rate by hour of the day (0 to 23, in the record's own zone), the hours from `hours[0]` to `hours[1]`.
    A record within one hour is read from its summary, as in healthDaySamples. */
export const healthHeartHours = (
  sql: Sql,
  { user, zone }: HealthWho,
  days: HealthDays,
  phones: number,
  hours: [number, number]
) => sql<{ origin: string; day: number; hour: number; total: number; min: number; max: number; count: number }[]>`
  with r as not materialized (
    select r.*, floor((extract(epoch from r.start_at) + r.zone) / 3600)::int as ha,
      floor((extract(epoch from coalesce(r.end_at, r.start_at)) + r.zone) / 3600)::int as hb
    from (
      select r.origin, r.start_at, r.end_at, r.readings, r.data, ${offset(sql, zone)} as zone,
        ${once(sql, phones)} as counts
      from health.records r
      where r.user_id = ${user} and r.type = 'HeartRate' and r.deleted_at is null and r.readings is not null
        and ${within(sql, days)}) r where counts)
  select origin, floor(h / 24.0)::int as day, (h - 24 * floor(h / 24.0))::int as hour, sum(total) as total,
    min(min) as min, max(max) as max, sum(count)::int as count
  from (
    select r.origin, r.ha as h, r.readings[1] as count, r.readings[2] as total, r.readings[3] as min,
      r.readings[4] as max
    from r where r.ha = r.hb
    union all
    select r.origin, floor((s.at / 1000 + r.zone) / 3600)::int, 1, s.v, s.v, s.v
    from r ${readings(sql, 'samples')}
    -- Only those that reach into the hours asked for are taken apart.
    where r.ha <> r.hb and s.at is not null and s.v is not null
      and (floor(r.ha / 24.0) <> floor(r.hb / 24.0)
        or (r.hb - 24 * floor(r.hb / 24.0) >= ${hours[0]} and r.ha - 24 * floor(r.ha / 24.0) <= ${hours[1]}))) x
  where h >= ${days.first * 24} and h < ${(days.last + 1) * 24}
    and h - 24 * floor(h / 24.0) between ${hours[0]} and ${hours[1]}
  group by 1, 2, 3 order by 1, 2, 3`

/** One app's heart rate of a day by the minute. */
export interface HealthHeartDay {
  origin: string
  day: number
  /** How many minutes have a reading. The others are unknown. */
  measured: number
  /** The lowest and highest reading of the day. */
  min: number
  max: number
  /** Minutes since 1970 in UTC, oldest first, the average of each, and its seconds east of UTC. Those under `least` are left out. */
  minutes: number[]
  bpm: number[]
  zones: number[]
}
/** Heart rate averaged by the minute, app by app. A record within one minute is read from its summary, as in
    healthDaySamples. `least`: only the minutes with at least this average are listed. */
export const healthHeartMinutes = (
  sql: Sql,
  { user, zone }: HealthWho,
  days: HealthDays,
  phones: number,
  least: number
) => sql<HealthHeartDay[]>`
  with r as not materialized (
    select r.*, floor(extract(epoch from r.start_at) / 60)::int as ma,
      floor(extract(epoch from coalesce(r.end_at, r.start_at)) / 60) as mb
    from (
      select r.origin, r.start_at, r.end_at, r.readings, r.data, ${offset(sql, zone)} as zone,
        ${once(sql, phones)} as counts
      from health.records r
      where r.user_id = ${user} and r.type = 'HeartRate' and r.deleted_at is null and r.readings is not null
        and ${within(sql, days)}) r where counts)
  select origin, day, count(*)::int as measured, min(min) as min, max(max) as max,
    coalesce(array_agg(m order by m) filter (where v >= ${least}), '{}') as minutes,
    coalesce(array_agg(v order by m) filter (where v >= ${least}), '{}') as bpm,
    coalesce(array_agg(zone order by m) filter (where v >= ${least}), '{}') as zones
  from (
    -- Over the change of a time zone a minute is still one minute.
    select origin, m, max(zone) as zone, floor((m * 60.0 + max(zone)) / 86400)::int as day,
      sum(total) / sum(count) as v, min(min) as min, max(max) as max
    from (
      select r.origin, r.zone, r.ma as m, r.readings[1] as count, r.readings[2] as total, r.readings[3] as min,
        r.readings[4] as max
      from r where r.ma = r.mb
      union all
      select r.origin, r.zone, floor(s.at / 60000)::int, 1, s.v, s.v, s.v
      from r ${readings(sql, 'samples')}
      where r.ma <> r.mb and s.v is not null
        -- Also keeps a time that makes no sense away from the int.
        and s.at between ${days.first * DAY - ZONES} and ${(days.last + 1) * DAY + ZONES}) x
    group by origin, m) y
  where day between ${days.first} and ${days.last}
  group by 1, 2 order by 1, 2`

/** The first day with a record of each of the types. */
export const healthFirstDays = (sql: Sql, { user, zone }: HealthWho, types: readonly string[]) => sql<
  { day: number }[]
>`
  select floor((extract(epoch from r.start_at) + ${offset(sql, zone)}) / 86400)::int as day
  from unnest(${types as string[]}::text[]) t(type) cross join lateral (
    select r.start_at, r.zone_offset from health.records r
    where r.user_id = ${user} and r.type = t.type and r.deleted_at is null order by r.start_at limit 1) r`

/** Health Connect's own step total of each day, the newest when two installations of the app sent one. */
export const healthDaySteps = (sql: Sql, user: string, first: string, last: string) => sql<
  { day: string; steps: number }[]
>`
  select distinct on (r.data->>'day') r.data->>'day' as day, (r.data->'count')::float8 as steps
  from health.records r
  where r.user_id = ${user} and r.type = 'StepsDaily' and r.deleted_at is null
    and r.data->>'day' between ${first} and ${last} and jsonb_typeof(r.data->'count') = 'number'
  order by r.data->>'day', r.modified_at desc, r.received_at desc`

export interface HealthSession {
  id: string
  origin: string
  start: number
  end: number
  /** Seconds east of UTC at the start and at the end. */
  zone: number
  endZone: number
  data: Record<string, unknown>
}
/** The sleeps or workouts that touch the days, or the day either side of them, oldest first. */
export const healthSessions = (
  sql: Sql,
  { user, zone }: HealthWho,
  { first, last }: HealthDays,
  phones: number,
  type: 'SleepSession' | 'ExerciseSession'
) => sql<HealthSession[]>`
  select id, origin, start, "end", zone, coalesce("endZone", zone) as "endZone", data from (
    select r.hc_id as id, r.origin, ${ms(sql, sql`r.start_at`)} as start, ${ms(sql, sql`r.end_at`)} as "end",
      ${offset(sql, zone)} as zone, r.data, ${once(sql, phones)} as counts,
      case when abs(${sane(sql, sql`r.data->'endZoneOffset'`)}) <= 64800 then (r.data->'endZoneOffset')::float8::int end as "endZone"
    from health.records r
    where r.user_id = ${user} and r.type = ${type} and r.deleted_at is null and r.end_at > r.start_at
      and ${within(sql, { first: first - 1, last: last + 1 })}) x
  where counts order by start, id`
