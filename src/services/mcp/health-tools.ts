/* The health tools (docs/HEALTH_DATA.md): what the phone sent of Health Connect, through the api's
   `tokenHealth` procedures, with a token that holds `health` or `cycle`. Reading only.

   A model reads every character of an answer, and a night of heart rate is thousands of readings: rows come
   as lines of comma-separated values, an answer stops at MAX_CHARS, and says so with where to go on. */
import { z } from 'zod'
import { clockOf } from '@forklift/core/time'
import { defineTool } from './tool.ts'
import { apiConfig, healthCall, type HealthAnswers } from './api-client.ts'

/** The most characters of rows or records in one answer. */
export const MAX_CHARS = 30_000

type Day = HealthAnswers['days']['days'][number]
type HealthRecord = HealthAnswers['records']['records'][number]

const ESTIMATES =
  'Energy (kcal) and sleep stages (light, deep, REM) are the watch’s estimates, not measurements: use them for trends, not as exact amounts.'
const MISSING = 'A missing value means nobody measured it: it is unknown, not 0.'

const app = z.string().max(300).optional()
const FIRST_APP =
  'Read this app first, by package name, wherever it has the number. If left out, the app with the most days.'
const from = z
  .string()
  .max(40)
  .describe('YYYY-MM-DD for the start of that day, or YYYY-MM-DDTHH:MM in the user’s zone (an offset may follow).')
const to = z
  .string()
  .max(40)
  .optional()
  .describe('YYYY-MM-DD, that day included, or YYYY-MM-DDTHH:MM, not included. Now if left out.')

/* ---------------------------------------------------------------- the days ---- */

const clock = (iso: string | undefined) => iso?.slice(11, 16)
const COLUMNS = {
  steps: d => d.steps,
  asleepMinutes: d => d.asleepMinutes,
  sleepStart: d => clock(d.sleepStart),
  sleepEnd: d => clock(d.sleepEnd),
  deepMinutes: d => d.deepMinutes,
  remMinutes: d => d.remMinutes,
  restingHeartRateBpm: d => d.restingHeartRateBpm,
  nightHeartRateBpm: d => d.nightHeartRateBpm,
  heartRateAverageBpm: d => d.heartRateAverageBpm,
  hrvRmssdMs: d => d.hrvRmssdMs,
  activeKcal: d => d.activeKcal,
  totalKcal: d => d.totalKcal,
  workouts: d => d.workouts?.map(w => `${w.kind} ${w.minutes} min`).join(' + '),
  weightKg: d => d.weightKg,
  bodyFatPercent: d => d.bodyFatPercent,
  // Only when asked for.
  lightMinutes: d => d.lightMinutes,
  awakeMinutes: d => d.awakeMinutes,
  inBedMinutes: d => d.inBedMinutes,
  sleepParts: d => d.sleepParts,
  napMinutes: d => d.napMinutes,
  heartRateMinBpm: d => d.heartRateMinBpm,
  heartRateMaxBpm: d => d.heartRateMaxBpm,
  heartRateSamples: d => d.heartRateSamples,
  totalKcalMinutes: d => d.totalKcalMinutes,
  distanceMeters: d => d.distanceMeters,
  floors: d => d.floors,
  elevationMeters: d => d.elevationMeters,
  wheelchairPushes: d => d.wheelchairPushes,
  workoutMinutes: d => d.workoutMinutes,
  oxygenSaturationPercent: d => d.oxygenSaturationPercent,
  breathsPerMinute: d => d.breathsPerMinute,
  skinTemperatureDeltaCelsius: d => d.skinTemperatureDeltaCelsius,
  bodyTemperatureCelsius: d => d.bodyTemperatureCelsius,
  vo2MaxMlPerMinutePerKg: d => d.vo2MaxMlPerMinutePerKg,
  systolicMmHg: d => d.systolicMmHg,
  diastolicMmHg: d => d.diastolicMmHg,
  bloodGlucoseMmolPerLiter: d => d.bloodGlucoseMmolPerLiter,
  leanMassKg: d => d.leanMassKg,
  boneMassKg: d => d.boneMassKg,
  bodyWaterKg: d => d.bodyWaterKg,
  basalKcalPerDay: d => d.basalKcalPerDay,
  heightMeters: d => d.heightMeters,
  hydrationLiters: d => d.hydrationLiters,
  foodKcal: d => d.foodKcal,
  foodProteinGrams: d => d.foodProteinGrams,
  foodCarbsGrams: d => d.foodCarbsGrams,
  foodFatGrams: d => d.foodFatGrams
} as const satisfies Record<string, (d: Day) => string | number | undefined>
type Column = keyof typeof COLUMNS
export const DAY_COLUMNS = Object.keys(COLUMNS) as Column[]
const DEFAULT_COLUMNS = DAY_COLUMNS.slice(0, DAY_COLUMNS.indexOf('lightMinutes'))

// What `sources` files a column under: a night and a day's heart rate are each one app's.
const sourceName = (c: Column): string =>
  /^(asleep|sleep|deep|rem|light|awake|inBed|nap)/.test(c)
    ? 'sleep'
    : c.startsWith('heartRate') || c === 'nightHeartRateBpm'
      ? 'heartRateAverageBpm'
      : c === 'totalKcalMinutes'
        ? 'totalKcal'
        : c

/** As many of `lines` as fit in MAX_CHARS, one at least. */
export function fitting(lines: readonly string[]): string[] {
  let chars = 0
  const over = lines.findIndex((l, i) => (chars += l.length + 8) > MAX_CHARS && i > 0)
  return over < 0 ? [...lines] : lines.slice(0, over)
}

/** The days as a table: the columns that hold anything, one line a day. */
export function dayTable(answer: HealthAnswers['days'], asked: readonly Column[]) {
  const { days, sources } = answer
  const value = (d: Day, c: Column): string | number | undefined => COLUMNS[c](d)
  const columns = asked.filter(c => days.some(d => value(d, c) !== undefined))
  const lines = days.map(d => [d.day, ...columns.map(c => value(d, c) ?? '')].join(','))
  const rows = fitting(lines)
  const next = days[rows.length]?.day ?? answer.next
  const names = [...new Set(columns.map(sourceName))].filter(n => n !== 'workouts' && n !== 'workoutMinutes')
  const others = Map.groupBy(
    days.flatMap(d => names.flatMap(n => (d.apps?.[n] ? [`${n}: ${d.apps[n]}`] : []))),
    s => s
  )
  // Those after the last upload have nothing at all: only what looks like a whole day needs the warning.
  const partial = days.filter(d => d.partial && Object.keys(d).length > 2).map(d => d.day)
  return {
    time_zone: answer.timeZone,
    columns: ['day', ...columns].join(','),
    rows,
    ...(columns.length < asked.length ? { nothing_measured: asked.filter(c => !columns.includes(c)) } : {}),
    sources: Object.fromEntries(names.flatMap(n => (sources[n] ? [[n, sources[n]]] : []))),
    ...(others.size ? { other_sources: [...others].map(([s, l]) => `${s} on ${l.length} days`) } : {}),
    ...(partial.length ? { partial_days: partial } : {}),
    ...(next
      ? { cut: `Not all days fit. Call again with from: "${next}" for the rest, or ask for fewer columns.` }
      : {})
  }
}

/* ------------------------------------------------------------- the records ---- */

const isTime = (n: unknown): n is number => typeof n === 'number' && Math.abs(n) < 8e15
// One record must not fill an answer: a long note or list is cut, and says so.
const MAX_TEXT = 1000
const MAX_LIST = 300
function short(v: unknown): unknown {
  if (typeof v === 'string' && v.length > MAX_TEXT) return `${v.slice(0, MAX_TEXT)}… (cut, ${v.length} characters)`
  if (Array.isArray(v))
    return [...v.slice(0, MAX_LIST).map(short), ...(v.length > MAX_LIST ? [`… ${v.length - MAX_LIST} more`] : [])]
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, short(x)]))
  return v
}
// Sleep stages, workout segments and laps come with ms: as clock times of the record's own zone.
const spanText = (o: Record<string, unknown>, tz: string): unknown => {
  const { start, end, stage, name, ...rest } = o
  if (!isTime(start) || !isTime(end)) return o
  const at = `${clockOf(start, tz)}-${clockOf(end, tz)}`
  if (typeof name === 'string') return `${at} ${name}`
  return { at, ...(stage === undefined ? {} : { stage }), ...rest }
}
// The bookkeeping of Health Connect: of no use to a model, and repeated in every record.
const SKIP = new Set(['recordingMethod', 'clientRecordId', 'clientRecordVersion', 'device', 'endZoneOffset'])
// Clock times inside a record go by its start. When the clocks changed on the way, that has to be said.
const stageClock = (start: string, end: string) =>
  start.slice(-6) === end.slice(-6) ? {} : { clock_times_inside_are: `UTC${start.slice(-6)}` }
export function readableRecord(r: HealthRecord) {
  const tz = r.start.slice(-6)
  const data = Object.entries(r.data).flatMap(([k, v]): [string, unknown][] => {
    if (SKIP.has(k)) return []
    if ((k === 'samples' || k === 'deltas') && Array.isArray(v))
      return [[k, `${v.length} readings: get_health_samples shows them`]]
    if (Array.isArray(v))
      return [[k, v.map((x: unknown) => (x && typeof x === 'object' ? spanText(x as Record<string, unknown>, tz) : x))]]
    return [[k, v]]
  })
  return {
    start: r.start,
    ...(r.end ? { end: r.end, ...stageClock(r.start, r.end) } : {}),
    app: r.app,
    ...(short(Object.fromEntries(data)) as object)
  }
}

export const HEALTH_TOOLS = [
  defineTool({
    name: 'get_health_overview',
    description: `What health data the user’s phone sent from Health Connect: every record type with its unit, first and last day, how many records and days, the days missing in between, and the apps that wrote it. Start here when you do not know what there is. ${ESTIMATES} \`last_upload\` is when the phone last sent anything: it sends only while the app is open.`,
    schema: {},
    async handler() {
      const o = await healthCall(apiConfig(), 'overview', undefined)
      return {
        time_zone: o.timeZone,
        last_upload: o.lastUpload,
        types: o.types.map(t => ({
          type: t.type,
          about: t.about,
          unit: t.sampleUnit ?? t.values.join(', '),
          records: t.records,
          ...(t.first && t.last ? { first: t.first.slice(0, 10), last: t.last.slice(0, 10) } : {}),
          days: t.days,
          ...(t.missingDays
            ? {
                missing_days: t.missingDays,
                longest_gaps: t.longestGaps.map(g => `${g.from} to ${g.to} (${g.days} days)`)
              }
            : {}),
          apps: t.apps.map(a => `${a.app}: ${a.records} records on ${a.days} days`),
          ...(t.deletedRecords ? { deleted_on_the_phone: t.deletedRecords } : {})
        })),
        ...(o.notIncluded.length ? { not_allowed_to_see: o.notIncluded } : {})
      }
    }
  }),
  defineTool({
    name: 'get_health_days',
    description: `One line per calendar day of the user’s health data: steps, sleep, resting and average heart rate, HRV, energy, workouts, weight and more. The best start for trends and for anything over more than a day or two; months fit in one answer. ${MISSING} ${ESTIMATES} A night counts for the day the user woke up, so \`sleepStart\` is often the evening before; naps are apart. Each number is from one app (\`sources\`), so two apps counting the same walk are never added up. Leave \`partial_days\` out of averages: the first day there is, and the one the phone last sent on. \`nightHeartRateBpm\` is the mean from 01:00 to 05:00, finer than the watch’s own rounded resting heart rate. Where \`totalKcalMinutes\` is under 1440, \`totalKcal\` covers only that much of the day. Weight and what a scale measures are ForkLift’s own log where the user allowed Body weight and Body measurements (the source is then \`io.github.effcamp.forklift\`), and else what other apps wrote to Health Connect. Food is better read with get_food_history, and lifting with list_workouts.`,
    schema: {
      from: z.iso.date().optional().describe('The first day, YYYY-MM-DD. 30 days up to `to` if left out.'),
      to: z.iso.date().optional().describe('The last day, included. Today if left out.'),
      columns: z
        .array(z.enum(DAY_COLUMNS as [Column, ...Column[]]))
        .max(DAY_COLUMNS.length)
        .optional()
        .describe(`Which numbers. If left out: ${DEFAULT_COLUMNS.join(', ')}.`),
      app: app.describe(FIRST_APP)
    },
    handler: async p =>
      dayTable(
        await healthCall(apiConfig(), 'days', { from: p.from, to: p.to, app: p.app }),
        p.columns?.length ? [...new Set(p.columns)] : DEFAULT_COLUMNS
      )
  }),
  defineTool({
    name: 'get_health_day',
    description: `Everything about one day of the user’s health data: every number there is, the night that ended that day with its stages, naps, workouts, and heart rate by the hour. For a question about one date, such as last night (today’s date). ${MISSING} ${ESTIMATES} \`sources\` says which app each number is from. With \`partial\`, the day is not whole.`,
    schema: {
      date: z.iso.date().describe('YYYY-MM-DD. A night is on the day the user woke up.'),
      app: app.describe(FIRST_APP)
    },
    async handler(p) {
      const a = await healthCall(apiConfig(), 'day', { date: p.date, app: p.app })
      return {
        time_zone: a.timeZone,
        ...a.day,
        sources: a.sources,
        sleep: a.sleep.map(s => ({
          start: s.start,
          end: s.end,
          ...stageClock(s.start, s.end),
          stages: short(s.stages.map(x => `${clock(x.start)}-${clock(x.end)} ${x.name}`))
        })),
        heart_rate_columns: 'hour,average,min,max,readings',
        heart_rate: a.heartRateByHour.map(h => [h.hour, h.average, h.min, h.max, h.count].join(','))
      }
    }
  }),
  defineTool({
    name: 'get_health_samples',
    description:
      'Heart rate through the day or night, or another type of many readings (Speed, Power, StepsCadence, CyclingPedalingCadence, SkinTemperature), as one line per bucket of minutes: its start, average, lowest, highest and how many readings. Use it for one night, a workout or a few days; for longer, use get_health_days. The readings are one app’s: `other_apps` names the rest. A bucket that is not there had no readings.',
    schema: {
      type: z.string().max(40).default('HeartRate').describe('Heart rate if left out.'),
      from,
      to,
      bucket_minutes: z
        .number()
        .int()
        .min(0)
        .max(60)
        .default(5)
        .describe('Minutes per line: 1, 5 or 60, for example. 0 gives every reading as it was taken: a lot of lines.'),
      app: app.describe('Only this app’s, by package name. If left out, the app with the most days.')
    },
    async handler(p) {
      const a = await healthCall(apiConfig(), 'samples', {
        type: p.type,
        from: p.from,
        to: p.to,
        app: p.app,
        bucketMinutes: p.bucket_minutes,
        limit: 1000
      })
      const bucketed = a.bucketMinutes > 0
      const rows = fitting(
        a.samples.map(s =>
          bucketed
            ? // The seconds of a bucket's start are always 00.
              [s.at.slice(0, 16) + s.at.slice(-6), s.value, s.min, s.max, s.count].join(',')
            : `${s.at},${s.value}`
        )
      )
      const next = a.samples[rows.length]?.at ?? a.next
      return {
        type: a.type,
        unit: a.unit,
        time_zone: a.timeZone,
        app: a.app,
        ...(a.otherApps.length ? { other_apps: a.otherApps } : {}),
        columns: bucketed ? 'start,average,min,max,readings' : 'at,value',
        rows,
        ...(next
          ? {
              cut: `Not all of it fits. Call again with from: "${next}" and app: "${a.app}" for the rest, or with a larger bucket_minutes.`
            }
          : {})
      }
    }
  }),
  defineTool({
    name: 'get_health_records',
    description: `The records of one type as an app wrote them, oldest first: a night with every sleep stage, each blood pressure reading, a workout’s segments. Those that start in the range: for a night, start the evening before. Every app’s, so two may hold the same walk: do not add them up, use get_health_days for totals. ${ESTIMATES}`,
    schema: {
      type: z.string().max(40).describe('The record type, from get_health_overview, such as SleepSession.'),
      from,
      to,
      app: app.describe('Only this app’s, by package name.'),
      limit: z.number().int().min(1).max(100).default(25).describe('The most records.'),
      cursor: z.string().max(1000).optional().describe('`next_cursor` of the answer before, with the same arguments.')
    },
    async handler(p) {
      const ask = (limit: number) =>
        healthCall(apiConfig(), 'records', {
          type: p.type,
          from: p.from,
          to: p.to,
          app: p.app,
          cursor: p.cursor,
          limit
        })
      let page = await ask(p.limit)
      const fits = fitting(page.records.map(r => JSON.stringify(readableRecord(r), null, 2))).length
      // Asked again for what fits, for the cursor that goes on from there.
      if (fits < page.records.length) page = await ask(fits)
      return {
        type: p.type,
        time_zone: page.timeZone,
        records: page.records.map(readableRecord),
        ...(page.next ? { cut: 'There are more. Call again with this cursor.', next_cursor: page.next } : {})
      }
    }
  })
]
