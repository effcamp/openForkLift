/* What a scoped token reads of the health records (docs/HEALTH_DATA.md): the `tokenHealth.*` calls
   (trpc/token-health.ts) and the export (server.ts). server.ts checks the token and its owner; which types it
   may see follows from its scopes here (`typesFor`), and every query names them. */
import type { ScopesIn } from './tokens.ts'
import { allows } from './tokens.ts'
import { HttpError } from './http-error.ts'
import * as mod from '@forklift/db'
import { HEALTH_TYPES, SLEEP_STAGES } from '@forklift/db'
import type { Db, HealthRow, HealthSpan } from '@forklift/db'
import { AVERAGES, FIRSTS, SUMS, asked, buildDays, exerciseName, offsetZone, round } from './health-days.ts'
import type { HealthDay } from './health-days.ts'
import {
  addDays,
  dayFrom,
  dayNumber,
  dayOf,
  daysBetween,
  isDay,
  isoAt,
  parseInstant,
  startOfDay,
  today
} from '@forklift/core/time'

/** The most days one call answers. */
export const MAX_DAYS = 400
/** The most characters of records one page holds, one record at least. */
const PAGE_SIZE = 2_000_000
// Health queries at a time. The pool is small, and the phone's sync and the diary need it too.
const AT_ONCE = 2

export interface HealthReader {
  user: string
  /** The profile's zone: for days, and for records that do not say theirs. */
  zone: string
  scopes: ScopesIn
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
  const endZone = typeof endZoneOffset === 'number' ? endZoneOffset : r.zone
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

export function createHealthData(db: Db) {
  let running = 0
  const waiting: (() => void)[] = []
  /** One read, once fewer than AT_ONCE run. A failed query's error can quote a value, so only its code goes on. */
  async function read<T>(fn: Parameters<typeof mod.readHealth<T>>[1]): Promise<T> {
    if (running >= AT_ONCE) await new Promise<void>(go => waiting.push(go))
    else running++
    try {
      return await mod.readHealth(db, fn)
    } catch (e) {
      if (e instanceof HttpError) throw e
      const code = e && typeof e === 'object' && 'code' in e && typeof e.code === 'string' ? e.code : 'no code'
      if (code === '57014')
        throw new HttpError(503, 'that took too long: ask for a shorter range', { code: 'too-long' })
      // oxlint-disable-next-line preserve-caught-error -- the cause is what must not reach the log
      throw new Error(`health records: the database refused (${code})`)
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  }

  return {
    /** What is there, type by type. */
    async overview(who: HealthReader) {
      const { rows, last } = await read(async sql => ({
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
    async days(who: HealthReader, input: { from?: string | undefined; to?: string | undefined }) {
      const to = input.to ?? today(who.zone)
      const from = input.from ?? addDays(to, -29)
      if (from > to) throw new HttpError(400, '`from` must not be after `to`')
      const end = daysBetween(from, to) >= MAX_DAYS ? addDays(from, MAX_DAYS - 1) : to
      const span = { first: dayNumber(from), last: dayNumber(end) }
      const found = await read(async sql => {
        const { last, phones } = await mod.healthUploads(sql, who.user)
        const sums = await mod.healthDaySums(sql, who, span, phones, asked(SUMS))
        const readings = await mod.healthDayReadings(sql, who, span, asked([...AVERAGES, ...FIRSTS]))
        const heart = await mod.healthDaySamples(sql, who, span, 'HeartRate')
        const skin = await mod.healthDaySamples(sql, who, span, 'SkinTemperature')
        const sleep = await mod.healthSessions(sql, who, span, phones, 'SleepSession')
        const workouts = await mod.healthSessions(sql, who, span, phones, 'ExerciseSession')
        // Which app goes first matters only where there are two.
        const seen = Map.groupBy(
          [
            ...sums,
            ...readings,
            ...heart.map(r => ({ type: 'HeartRate', origin: r.origin })),
            ...skin.map(r => ({ type: 'SkinTemperature', origin: r.origin })),
            ...sleep.map(r => ({ type: 'SleepSession', origin: r.origin })),
            ...workouts.map(r => ({ type: 'ExerciseSession', origin: r.origin }))
          ],
          r => r.type
        )
        const several = [...seen].filter(([, l]) => new Set(l.map(r => r.origin)).size > 1).map(([type]) => type)
        return {
          uploaded: last === null ? null : dayNumber(dayOf(last, who.zone)),
          steps: await mod.healthDaySteps(sql, who.user, from, end),
          apps: await mod.healthApps(sql, who, several),
          sums,
          readings,
          heart,
          skin,
          sleep,
          workouts
        }
      })
      const answer = buildDays({ ...span, ...found })
      return { timeZone: who.zone, from, to: end, next: end === to ? null : addDays(end, 1), ...answer }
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
      const got = await read(async sql => {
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
                bucket,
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
      const page = await read(sql =>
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
      for (const type of a.types) {
        let after: { start: number; id: string } | undefined
        for (;;) {
          const page = await read(sql =>
            mod.healthPage(sql, {
              user: who.user,
              type,
              from: a.from,
              to: a.to,
              origin: a.app,
              after,
              limit: 1000,
              size: PAGE_SIZE
            })
          )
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
