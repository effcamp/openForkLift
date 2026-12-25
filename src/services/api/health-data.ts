/* Reading the health records (docs/HEALTH_DATA.md): for a scoped token the `tokenHealth.*` calls (trpc/token-health.ts)
   and the export (server.ts), for the app its heart rate (`health.heart*`, trpc/router.ts). server.ts checks the token and its owner; which types it
   may see follows from its scopes here (`typesFor`), and every query names them. */
import type { ScopesIn } from './tokens.ts'
import { allows } from './tokens.ts'
import { HttpError } from './http-error.ts'
import * as mod from '@forklift/db'
import { HEALTH_TYPES, SLEEP_STAGES } from '@forklift/db'
import type { Db, HealthRow, HealthSpan } from '@forklift/db'
import {
  AVERAGES,
  FIRSTS,
  NIGHT_HOURS,
  SUMS,
  asked,
  buildDays,
  exerciseName,
  LOGGED_KINDS,
  loggedReadings,
  measured,
  offsetZone,
  preferring,
  round,
  sleepsByDay,
  stagesOf,
  withLog
} from './health-days.ts'
import type { HealthDay } from './health-days.ts'
import { heartDay, heartDays, pickApp, restingDays, restingOf } from './health-heart.ts'
import {
  heartLine,
  lineStep,
  loggedSpans,
  type HeartLine,
  type HeartStep,
  type ZoneLimits
} from '@forklift/core/heart-zones'
import {
  addDays,
  dayFrom,
  dayNumber,
  dayOf,
  daysBetween,
  isDay,
  isoAt,
  offsetOf,
  parseInstant,
  startOfDay,
  today
} from '@forklift/core/time'

/** The most days one call answers. */
export const MAX_DAYS = 400
/** The most characters of records one page holds, one record at least. */
const PAGE_SIZE = 2_000_000
// Dates outside these are a slip of the pen, and the farthest of them are more than Postgres holds.
const YEARS = { first: 1900, last: 2200 }
const checkYear = (text: string) => {
  const year = Number(text.slice(0, 4))
  if (year < YEARS.first || year > YEARS.last)
    throw new HttpError(400, `"${text}" is not between the years ${YEARS.first} and ${YEARS.last}`)
}
// Health queries at a time. The pool is small, and the phone's sync and the diary need it too.
const AT_ONCE = 2
// And as many may wait. A client that gave up and asks again must not build a queue.
const WAITING = 20

export interface HealthReader {
  user: string
  /** The profile's zone: for days, and for records that do not say theirs. */
  zone: string
  scopes: ScopesIn
  /** Whether who asked has gone away, so that a read still waiting is not made. */
  gone?: () => boolean
}
/** The record types these scopes may read. */
export const typesFor = (scopes: ScopesIn): string[] =>
  Object.keys(HEALTH_TYPES).filter(t => allows(scopes, HEALTH_TYPES[t]?.cycle ? 'cycle' : 'health', 'view'))

/** Refuses a type that does not exist, or that these scopes do not hold. */
export function checkType(scopes: ScopesIn, type: string): void {
  const known = Object.hasOwn(HEALTH_TYPES, type) ? HEALTH_TYPES[type] : undefined
  if (!known) throw new HttpError(400, `there is no health record type "${type}": the overview lists them`)
  if (!typesFor(scopes).includes(type))
    throw new HttpError(403, `this token may not see ${known.cycle ? 'cycle tracking' : 'health data'}`, {
      code: 'scope'
    })
}

/** `from` and `to` as instants: a day is the whole day, `to` included; a time is that moment. */
export function spanOf(from: string, to: string | undefined, zone: string): HealthSpan {
  const at = (text: string, end: boolean): number => {
    if (/^\d{4}-/.test(text)) checkYear(text)
    if (isDay(text)) return startOfDay(end ? addDays(text, 1) : text, zone)
    const ms = parseInstant(text, zone)
    if (ms === null)
      throw new HttpError(
        400,
        `"${text}" is neither a day (YYYY-MM-DD) nor a time (YYYY-MM-DDTHH:MM, with an offset or in the profile’s own zone)`
      )
    return ms
  }
  const span = { from: at(from, false), to: to === undefined ? Date.now() : at(to, true) }
  if (span.from >= span.to) throw new HttpError(400, '`from` must be before `to`')
  return span
}

const local = (ms: number, zone: number | null, own: string) => isoAt(ms, zone === null ? own : offsetZone(zone))

/** A record as a token gets it: `data` as the phone sent it, with names beside Health Connect's numbers. */
export interface HealthRecordOut {
  id: string
  type: string
  app: string
  start: string
  end: string | null
  /** Seconds east of UTC where it was recorded; null when the app did not say, and the profile's zone is used. */
  zoneOffsetSeconds: number | null
  modified: string
  data: Record<string, unknown>
}
function recordOut(r: HealthRow, zone: string): HealthRecordOut {
  const { endZoneOffset, stages, exerciseType } = r.data
  const endZone = typeof endZoneOffset === 'number' && Math.abs(endZoneOffset) <= 64800 ? endZoneOffset : r.zone
  const data = { ...r.data }
  if (r.type === 'SleepSession' && Array.isArray(stages))
    data.stages = (stages as unknown[]).map(s =>
      s && typeof s === 'object' && 'stage' in s && typeof s.stage === 'number'
        ? { ...s, name: SLEEP_STAGES[s.stage] ?? 'unknown' }
        : s
    )
  if (typeof exerciseType === 'number') data.exerciseName = exerciseName(exerciseType)
  return {
    id: r.id,
    type: r.type,
    app: r.origin,
    start: local(r.start, r.zone, zone),
    end: r.end === null ? null : local(r.end, endZone, zone),
    zoneOffsetSeconds: r.zone,
    modified: isoAt(r.modified, 'UTC'),
    data
  }
}
const cursorOf = (r: HealthRow): string => Buffer.from(JSON.stringify([r.start, r.id])).toString('base64url')
function fromCursor(cursor: string): { start: number; id: string } {
  try {
    const [start, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as unknown[]
    if (typeof start === 'number' && Number.isSafeInteger(start) && typeof id === 'string' && !id.includes('\0'))
      return { start, id }
  } catch {
    /* refused below */
  }
  throw new HttpError(400, 'not a cursor of this call: send the `next` of the page before')
}

/** Days without a record between the first and the last one: the longest few, and how many in all. */
function gapsOf(days: readonly number[]) {
  const gaps = days.flatMap((d, i) => {
    const before = days[i - 1]
    return before === undefined || d - before <= 1
      ? []
      : [{ from: dayFrom(before + 1), to: dayFrom(d - 1), days: d - before - 1 }]
  })
  const longest = [...gaps].sort((a, b) => b.days - a.days).slice(0, 5)
  return {
    missingDays: gaps.reduce((n, g) => n + g.days, 0),
    longestGaps: longest.sort((a, b) => (a.from < b.from ? -1 : 1))
  }
}

/** The overview's types: one row per type, app and day in, one entry per type out. */
function typesOf(rows: Awaited<ReturnType<typeof mod.healthTypeDays>>, zone: string) {
  return [...Map.groupBy(rows, r => r.type)].flatMap(([type, all]) => {
    const list = all.filter(r => r.records > 0)
    const about = HEALTH_TYPES[type]
    if (!about) return []
    const span = (of: typeof list) => ({
      records: of.reduce((n, r) => n + r.records, 0),
      first: of.length ? isoAt(Math.min(...of.map(r => r.start ?? Infinity)), zone) : null,
      last: of.length ? isoAt(Math.max(...of.map(r => r.end ?? -Infinity)), zone) : null
    })
    const days = [...new Set(list.map(r => r.day))].sort((a, b) => a - b)
    return [
      {
        type,
        about: about.about,
        values: [...about.values],
        /** For a type of many readings, what tokenHealth.samples answers them in. */
        sampleUnit: about.samples?.unit ?? null,
        ...span(list),
        days: days.length,
        ...gapsOf(days),
        deletedRecords: all.reduce((n, r) => n + r.deleted, 0),
        apps: [...Map.groupBy(list, r => r.origin)].map(([app, of]) => ({ app, ...span(of), days: of.length }))
      }
    ]
  })
}

// Measured all day long: the first day with one of these began before the watch or the phone did.
const ALL_DAY = ['HeartRate', 'StepsDaily', 'TotalCaloriesBurned']

/** All that buildDays needs for some days. `app` goes first where it has anything. */
async function gather(
  sql: Parameters<Parameters<typeof mod.readHealth>[1]>[0],
  who: HealthReader,
  span: { first: number; last: number },
  app?: string
) {
  const { last, phones } = await mod.healthUploads(sql, who.user)
  const sums = measured(await mod.healthDaySums(sql, who, span, phones, asked(SUMS)), app)
  const readings = measured(await mod.healthDayReadings(sql, who, span, phones, asked([...AVERAGES, ...FIRSTS])), app)
  const heart = await mod.healthDaySamples(sql, who, span, phones, 'HeartRate')
  const nights = await mod.healthHeartHours(sql, who, span, phones, NIGHT_HOURS)
  const skin = await mod.healthDaySamples(sql, who, span, phones, 'SkinTemperature')
  const sleep = await mod.healthSessions(sql, who, span, phones, 'SleepSession')
  const workouts = await mod.healthSessions(sql, who, span, phones, 'ExerciseSession')
  // Which app goes first matters only where there are two.
  const of = (type: string, rows: readonly { origin: string }[]) => rows.map(r => ({ type, origin: r.origin }))
  const seen = Map.groupBy(
    [
      ...sums,
      ...readings,
      ...of('HeartRate', heart),
      ...of('SkinTemperature', skin),
      ...of('SleepSession', sleep),
      ...of('ExerciseSession', workouts)
    ],
    r => r.type
  )
  const several = [...seen].filter(([, l]) => new Set(l.map(r => r.origin)).size > 1).map(([type]) => type)
  const ranked = await mod.healthApps(sql, who, several)
  const firstDays = await mod.healthFirstDays(sql, who, ALL_DAY)
  return {
    uploaded: last === null ? null : dayNumber(dayOf(last, who.zone)),
    started: firstDays.length ? Math.min(...firstDays.map(r => r.day)) : null,
    steps: await mod.healthDaySteps(sql, who.user, dayFrom(span.first), dayFrom(span.last)),
    apps: new Map([...ranked].map(([type, order]) => [type, preferring(order, app)])),
    sums,
    readings,
    heart,
    nights,
    skin,
    sleep,
    workouts
  }
}

const offsetMs = (at: number, zone: string): number => {
  const [, sign, h, m] = /^([+-])(\d{2}):(\d{2})/.exec(offsetOf(at, zone)) ?? []
  return (sign === '-' ? -1 : 1) * (Number(h) * 60 + Number(m)) * 60_000
}

// The usual resting heart rate is the middle one of a year: the zones hang on it, and must not move with every bad night.
const RESTING_DAYS = 365
const RESTING = asked(AVERAGES.filter(m => m.metric === 'restingHeartRateBpm'))
/** The parts of the profile that say what was done when. */
type Logged = Parameters<typeof loggedSpans>[0]
// Which app goes first hangs on all there is, eight seconds of a year of heart rate, and the app asks for a year month by
// month. It hardly ever changes.
const orders = new Map<string, { at: number; order: string[] }>()
const ORDER_KEPT_MS = 3_600_000
/** The apps of these rows, the one to read first at the front. Where there is one, nothing is asked. */
async function ranked(
  sql: Parameters<Parameters<typeof mod.readHealth>[1]>[0],
  who: HealthReader,
  type: string,
  rows: readonly { origin: string }[]
): Promise<string[]> {
  const apps = [...new Set(rows.map(r => r.origin))]
  if (apps.length < 2) return apps
  const key = `${who.user} ${type}`
  const kept = orders.get(key)
  // An app it has never heard of is a reason to look again.
  if (kept && Date.now() - kept.at < ORDER_KEPT_MS && apps.every(a => kept.order.includes(a))) return kept.order
  const order = (await mod.healthApps(sql, who, [type])).get(type) ?? apps
  orders.set(key, { at: Date.now(), order })
  return order
}

/** Reads of the health records, AT_ONCE at a time and the rest in a queue. */
function healthReads(db: Db) {
  let running = 0
  let waiting: { who: HealthReader; go: () => void; drop: (e: HttpError) => void }[] = []
  const nobody = () => new HttpError(503, 'nobody is waiting for this any more', { code: 'gone' })
  /** One read, once fewer than AT_ONCE run. `begun`: the next page of an answer under way, which waits however
      many do. A failed query's error can quote a value, so only its code goes on. */
  return async function read<T>(
    who: HealthReader,
    fn: Parameters<typeof mod.readHealth<T>>[1],
    { begun = false }: { begun?: boolean } = {}
  ): Promise<T> {
    if (running >= AT_ONCE) {
      if (waiting.length >= WAITING) {
        const left = waiting.filter(w => w.who.gone?.())
        waiting = waiting.filter(w => !left.includes(w))
        for (const w of left) w.drop(nobody())
      }
      if (waiting.length >= WAITING && !begun)
        throw new HttpError(503, 'too many health reads at once: try again in a minute', {
          code: 'busy',
          headers: { 'Retry-After': '60' }
        })
      await new Promise<void>((go, drop) => waiting.push({ who, go, drop }))
    } else running++
    try {
      if (who.gone?.()) throw nobody()
      return await mod.readHealth(db, fn)
    } catch (e) {
      if (e instanceof HttpError) throw e
      const code = e && typeof e === 'object' && 'code' in e && typeof e.code === 'string' ? e.code : 'no code'
      if (code === '57014' || code === '25P04')
        throw new HttpError(503, 'that took too long: ask for a shorter range', { code: 'too-long' })
      // oxlint-disable-next-line preserve-caught-error -- the cause is what must not reach the log
      throw new Error(`health records: the database refused (${code})`)
    } finally {
      const next = waiting.shift()
      if (next) next.go()
      else running--
    }
  }
}

/** The weight and the body of some days as ForkLift has them, as far as these scopes may see them. */
async function logged(db: Db, who: HealthReader, from: string, to: string) {
  const weighIns = allows(who.scopes, 'bodyweight', 'view')
  const [weights, body] = await Promise.all([
    weighIns ? mod.weightsKg(db, from, to) : [],
    // What is on a weigh-in is for who may see both (tokens.ts): the weight follows from the lean mass and the fat.
    allows(who.scopes, 'measurements', 'view') ? mod.bodyDays(db, from, to, LOGGED_KINDS, { weighIns }) : []
  ])
  return loggedReadings(weights, body)
}

/** The heart rate for the app's own pages. */
function heartReads(read: ReturnType<typeof healthReads>) {
  return {
    /** For the app: the usual resting heart rate, and since when there are readings. */
    async heart(who: HealthReader) {
      const day = dayNumber(today(who.zone))
      return read(who, async sql => {
        const { last, phones } = await mod.healthUploads(sql, who.user)
        const span = { first: day - RESTING_DAYS + 1, last: day }
        const rows = measured(await mod.healthDayReadings(sql, who, span, phones, RESTING))
        const [first] = await mod.healthFirstDays(sql, who, ['HeartRate'])
        return {
          resting: restingOf(rows, await ranked(sql, who, 'RestingHeartRate', rows)),
          first: first ? dayFrom(first.day) : null,
          lastUpload: last
        }
      })
    },

    /** For the app: the resting heart rate of each day there is one, all the years of it. */
    async heartResting(who: HealthReader) {
      return read(who, async sql => {
        const [first] = await mod.healthFirstDays(sql, who, ['RestingHeartRate'])
        if (!first) return restingDays([], [])
        const { phones } = await mod.healthUploads(sql, who.user)
        const span = { first: first.day, last: dayNumber(today(who.zone)) + 1 }
        const rows = measured(await mod.healthDayReadings(sql, who, span, phones, RESTING))
        return restingDays(rows, await ranked(sql, who, 'RestingHeartRate', rows))
      })
    },

    /** For the app: the minutes in each zone, day by day. A day without readings is left out. */
    async heartDays(
      who: HealthReader,
      { from, to, limits }: { from: string; to: string; limits: ZoneLimits },
      S: Logged
    ) {
      checkYear(from)
      checkYear(to)
      if (from > to || daysBetween(from, to) >= MAX_DAYS)
        throw new HttpError(400, `\`from\` to \`to\` is 1 to ${MAX_DAYS} days`)
      const span = { first: dayNumber(from), last: dayNumber(to) }
      return read(who, async sql => {
        const { phones } = await mod.healthUploads(sql, who.user)
        // An average that rounds up to the limit counts (zoneAt).
        const rows = await mod.healthHeartMinutes(sql, who, span, phones, limits[0] - 0.5)
        const sessions = await mod.healthSessions(sql, who, span, phones, 'ExerciseSession')
        return heartDays(pickApp(rows, await ranked(sql, who, 'HeartRate', rows)), sessions, loggedSpans(S), limits)
      })
    },

    /** For the app: one day by the minute, with what was done in it. */
    async heartDay(who: HealthReader, { date }: { date: string }, S: Logged) {
      checkYear(date)
      const n = dayNumber(date)
      const span = { first: n, last: n }
      return read(who, async sql => {
        const { phones } = await mod.healthUploads(sql, who.user)
        const rows = await mod.healthHeartMinutes(sql, who, span, phones, 0)
        const sleep = await mod.healthSessions(sql, who, span, phones, 'SleepSession')
        const workouts = await mod.healthSessions(sql, who, span, phones, 'ExerciseSession')
        const order = async (type: string, list: readonly { origin: string }[]) => ranked(sql, who, type, list)
        return heartDay({
          date,
          zone: {
            start: offsetMs(startOfDay(date, who.zone), who.zone) / 1000,
            end: offsetMs(startOfDay(addDays(date, 1), who.zone), who.zone) / 1000,
            at: ms => offsetMs(ms, who.zone) / 1000
          },
          found: pickApp(rows, await order('HeartRate', rows))[0] ?? null,
          sleep: { rows: sleep, order: await order('SleepSession', sleep) },
          workouts: { rows: workouts, order: await order('ExerciseSession', workouts) },
          logged: loggedSpans(S)
        })
      })
    },

    /** For the app: the heart rate over a workout, from the first app that has any of it. */
    async heartLine(who: HealthReader, span: HealthSpan): Promise<HeartLine & { app: string | null }> {
      const step = lineStep(span.to - span.from)
      return read(who, async sql => {
        const apps = await mod.healthAppsIn(sql, who.user, 'HeartRate', span)
        const order = await ranked(
          sql,
          who,
          'HeartRate',
          apps.map(origin => ({ origin }))
        )
        const { phones } = await mod.healthUploads(sql, who.user)
        // A record that touches the stretch may have no reading in it, or a single one, which is no line.
        let few: { origin: string; rows: HeartStep[] } | null = null
        for (const origin of order.filter(a => apps.includes(a))) {
          const rows: HeartStep[] = []
          let from: number | null = span.from
          while (from !== null) {
            const page = await mod.healthSamples(sql, {
              user: who.user,
              type: 'HeartRate',
              origin,
              from,
              to: span.to,
              phones,
              bucket: step,
              limit: 1000
            })
            rows.push(...page.rows)
            from = page.next
          }
          if (rows.length > 1) return { app: origin, ...heartLine(step, rows) }
          if (rows.length) few ??= { origin, rows }
        }
        return { app: few?.origin ?? null, ...heartLine(step, few?.rows ?? []) }
      })
    }
  }
}

export function createHealthData(db: Db) {
  const read = healthReads(db)
  return {
    ...heartReads(read),

    /** What is there, type by type. */
    async overview(who: HealthReader) {
      const { rows, last } = await read(who, async sql => ({
        rows: await mod.healthTypeDays(sql, who, typesFor(who.scopes)),
        last: (await mod.healthUploads(sql, who.user)).last
      }))
      return {
        timeZone: who.zone,
        lastUpload: last === null ? null : isoAt(last, who.zone),
        types: typesOf(rows, who.zone),
        /** What this token does not hold, whether or not there is any. */
        notIncluded: [
          ...(allows(who.scopes, 'health', 'view') ? [] : ['health data']),
          ...(allows(who.scopes, 'cycle', 'view') ? [] : ['cycle tracking'])
        ]
      }
    },

    /** One row per calendar day, at most MAX_DAYS of them; `next` is the day to go on from. */
    async days(
      who: HealthReader,
      input: { from?: string | undefined; to?: string | undefined; app?: string | undefined }
    ) {
      const to = input.to ?? today(who.zone)
      checkYear(to)
      const from = input.from ?? addDays(to, -29)
      checkYear(from)
      if (from > to) throw new HttpError(400, '`from` must not be after `to`')
      const end = daysBetween(from, to) >= MAX_DAYS ? addDays(from, MAX_DAYS - 1) : to
      const span = { first: dayNumber(from), last: dayNumber(end) }
      const found = await read(who, sql => gather(sql, who, span, input.app))
      const answer = buildDays({ ...span, ...withLog(found, await logged(db, who, from, end), input.app) })
      return { timeZone: who.zone, from, to: end, next: end === to ? null : addDays(end, 1), ...answer }
    },

    /** Everything about one day: its row, the sleep with its stages, and heart rate by the hour. */
    async day(who: HealthReader, { date, app }: { date: string; app?: string | undefined }) {
      checkYear(date)
      const n = dayNumber(date)
      const { found, hours } = await read(who, async sql => ({
        found: await gather(sql, who, { first: n, last: n }, app),
        hours: await mod.healthHeartHours(
          sql,
          who,
          { first: n, last: n },
          (await mod.healthUploads(sql, who.user)).phones,
          [0, 23]
        )
      }))
      const all = withLog(found, await logged(db, who, date, date), app)
      const { days, sources } = buildDays({ first: n, last: n, ...all })
      return {
        timeZone: who.zone,
        day: days[0] as HealthDay,
        sources,
        /** The parts of the night that ended on the day, and its naps, from the app its numbers are from. */
        sleep: (sleepsByDay(found.sleep.filter(s => s.origin === sources.sleep)).get(n) ?? []).flat().map(s => ({
          start: isoAt(s.start, offsetZone(s.zone)),
          end: isoAt(s.end, offsetZone(s.endZone)),
          stages: stagesOf(s).map(x => ({
            start: isoAt(x.start, offsetZone(s.zone)),
            end: isoAt(x.end, offsetZone(s.zone)),
            name: x.name
          }))
        })),
        /** The hours with readings, in the zone they were taken in. */
        heartRateByHour: hours
          .filter(h => h.origin === sources.heartRateAverageBpm)
          .map(h => ({ hour: h.hour, average: round(h.total / h.count, 1), min: h.min, max: h.max, count: h.count }))
      }
    },

    /** The readings of a type, in buckets or one by one. */
    async samples(
      who: HealthReader,
      input: {
        type: string
        from: string
        to?: string | undefined
        app?: string | undefined
        bucketMinutes: number
        limit: number
      }
    ) {
      checkType(who.scopes, input.type)
      const unit = HEALTH_TYPES[input.type]?.samples?.unit
      if (!unit) throw new HttpError(400, `${input.type} has no samples: read its records instead`)
      const span = spanOf(input.from, input.to, who.zone)
      const bucket = input.bucketMinutes * 60_000
      const got = await read(who, async sql => {
        const apps = await mod.healthAppsIn(sql, who.user, input.type, span)
        const ranked = apps.length > 1 ? ((await mod.healthApps(sql, who, [input.type])).get(input.type) ?? apps) : apps
        const app = input.app ?? ranked.find(a => apps.includes(a)) ?? null
        const page =
          app === null
            ? { rows: [], next: null }
            : await mod.healthSamples(sql, {
                user: who.user,
                type: input.type,
                origin: app,
                ...span,
                phones: (await mod.healthUploads(sql, who.user)).phones,
                bucket,
                // Hours start on the hour where the user lives, also where that is half past in UTC.
                offset: offsetMs(span.from, who.zone),
                limit: input.limit
              })
        return { app, otherApps: apps.filter(a => a !== app), ...page }
      })
      return {
        type: input.type,
        unit,
        timeZone: who.zone,
        /** One app's readings: two watches are never mixed. */
        app: got.app,
        otherApps: got.otherApps,
        bucketMinutes: input.bucketMinutes,
        samples: got.rows.map(r => ({
          at: isoAt(r.at, who.zone),
          value: round(r.average, 2),
          ...(bucket ? { min: r.min, max: r.max, count: r.count } : {})
        })),
        /** Go on with this as `from` (and the same `app`); null when that was all. */
        next: got.next === null ? null : isoAt(got.next, who.zone)
      }
    },

    /** Records of one type as the phone sent them, those that start in the range, a page at a time. */
    async records(
      who: HealthReader,
      input: {
        type: string
        from: string
        to?: string | undefined
        app?: string | undefined
        limit: number
        cursor?: string | undefined
      }
    ) {
      checkType(who.scopes, input.type)
      const page = await read(who, sql =>
        mod.healthPage(sql, {
          user: who.user,
          type: input.type,
          ...spanOf(input.from, input.to, who.zone),
          origin: input.app,
          after: input.cursor === undefined ? undefined : fromCursor(input.cursor),
          limit: input.limit,
          size: PAGE_SIZE
        })
      )
      const last = page.rows.at(-1)
      return {
        timeZone: who.zone,
        records: page.rows.map(r => recordOut(r, who.zone)),
        next: page.more && last ? cursorOf(last) : null
      }
    },

    /** Every record of the types in the range as lines of JSON, read a page at a time as they are sent on. */
    async *exportLines(who: HealthReader, a: HealthSpan & { types: readonly string[]; app?: string | undefined }) {
      let begun = false
      for (const type of a.types) {
        let after: { start: number; id: string } | undefined
        for (;;) {
          const page = await read(
            who,
            sql =>
              mod.healthPage(sql, {
                user: who.user,
                type,
                from: a.from,
                to: a.to,
                origin: a.app,
                after,
                limit: 1000,
                size: PAGE_SIZE
              }),
            { begun }
          )
          begun = true
          if (page.rows.length) yield page.rows.map(r => JSON.stringify(recordOut(r, who.zone)) + '\n').join('')
          after = page.rows.at(-1)
          if (!page.more || !after) break
        }
      }
    }
  }
}
export type HealthData = ReturnType<typeof createHealthData>
export type { HealthDay }
