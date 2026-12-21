// The training history as a spreadsheet (#647): Settings > Data > "Export as CSV".
//
// One row per set, the shape every other app's importer reads (Strong, Hevy and the like), so a
// file from here opens in Excel or Sheets and moves to another app without a converter. Numbers
// are written with a dot and no grouping, dates as ISO: a spreadsheet in any locale reads the columns right.
// Times are this device's, without an offset, since a spreadsheet and other apps read
// "2026-12-14 18:30" as a time and "2026-12-14T18:30-04:00" as text; how far they are from UTC has
// two columns of its own at the end, where a reader that goes by position never looks. The
// `exercise_id` column says which exercise a row is for certain: the name is for people.
//
// Body weight and measurements are a second file. They are one row per day, not per set, and a
// mixed file would leave every workout row with twenty empty measurement columns.

import { readingsOf } from '@forklift/core/weigh-ins'
import { tempoOf } from './tempo.ts'
import { EXIDX } from '@forklift/core/exercises'
import { capWords } from '@forklift/core/format'
import { MEASUREMENT_FIELDS, builtinCsvColumn, customCsvColumn, customDisplayValue } from '@forklift/core/measurements'
import { hasCompletedWork, isWarmupRow, isFailureSet, isSideSet, dropsOf } from '@forklift/core/workout-model'
import { bandsCell, bandsOf } from '@forklift/core/bands'
import { workoutDay } from '@forklift/core/history'
import { setNoteOf } from '@forklift/core/set-notes'
import { setTagCell } from '@forklift/core/set-tags'
import { hasLevel } from '@forklift/core/incline'
import type { MeasurementEntry, MeasurementState } from '@forklift/core/measurements'
import type { Reading } from '@forklift/core/weigh-ins'
import type { Entry, Exercise, SetRow, State, Workout } from '@forklift/core/model'
import { isInstant, offsetOf } from '@forklift/core/time'

/** The profile as the export reads it. */
type CsvState = State & MeasurementState
/** A stretch of days to export; either end may be open. */
export interface CsvRange {
  from?: string | null
  to?: string | null
}
type Cell = string | number

export const WORKOUT_COLUMNS = [
  'date',
  'start_time',
  'end_time',
  'workout',
  'workout_note',
  'exercise',
  'exercise_id',
  'body_part',
  'superset_id',
  'set',
  'set_type',
  'side',
  'weight',
  'unit',
  'reps',
  'rpe',
  'rir',
  'distance_km',
  'seconds',
  'incline',
  'resistance_level',
  'note',
  'set_note',
  'tempo',
  'bands',
  'set_color',
  'start_utc_offset',
  'end_utc_offset'
]

/** One CSV field, RFC 4180: quoted when it holds a comma, a quote or a line break. */
export function csvField(v: unknown): string {
  if (v == null) return ''
  let s = String(v)
  // A name starting with = + - @ is a formula to a spreadsheet, and a shared plan's name came from
  // someone else. The apostrophe is how spreadsheets spell "this is text"; the importer drops it.
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = "'" + s
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

const line = (cells: readonly unknown[]): string => cells.map(csvField).join(',')
// The BOM is for Excel, which reads a UTF-8 file without one as the system code page and turns
// every "ü" into two characters. The importer strips it again.
const csvText = (header: readonly string[], rows: readonly (readonly unknown[])[]): string =>
  '﻿' + [line(header), ...rows.map(line)].join('\r\n') + '\r\n'

// Dot decimal, no grouping, no float noise ("62.5", never "62,5" or "62.50000001").
const n = (v: unknown): string =>
  Number.isFinite(Number(v)) && v !== '' && v != null ? String(Math.round(Number(v) * 1e6) / 1e6) : ''
const p2 = (x: number): string => String(x).padStart(2, '0')
const stamp = (ms: unknown): string => {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || !ms) return ''
  const d = new Date(ms)
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`
}

// 'UTC-04:00', the UTC in front so that no spreadsheet makes a sum of it. Each end has its own: a
// workout over a clock change starts with one offset and ends with the other.
const offset = (ms: unknown): string => (isInstant(ms) && ms ? 'UTC' + offsetOf(ms) : '')

/**
 * A cardio set's distance, as short as it can be: speed × minutes is 4.708333 km for 25 minutes at
 * 11.3, which nobody wants in a spreadsheet. Two decimals (ten metres) mostly do; a short set
 * gets more, as many as our importer needs to read the same speed back (it rounds to 0.01 km/h).
 */
function distanceKm(s: SetRow): string {
  // Logged by distance (#887): that distance, as typed.
  if (Number(s.km) > 0) return n(Math.round(Number(s.km) * 10000) / 10000)
  const min = Number(s.min) || 0,
    speed = Number(s.speed) || 0
  const km = (speed * min) / 60
  if (!(km > 0)) return '0'
  const back = (x: number) => Math.round((x / (min / 60)) * 100)
  for (let d = 2; d < 6; d++) {
    const r = Math.round(km * 10 ** d) / 10 ** d
    if (back(r) === Math.round(speed * 100)) return String(r)
  }
  return n(km)
}

/** Workouts whose day falls inside [from, to] (ISO days, either may be null for open), oldest first. */
const workoutsIn = (S: CsvState, from: string | null | undefined, to: string | null | undefined): Workout[] =>
  (S.workouts || [])
    .filter(w => {
      const d = workoutDay(w)
      return d && (!from || d >= from) && (!to || d <= to)
    })
    .sort((a, b) =>
      workoutDay(a) === workoutDay(b)
        ? (a.start || 0) - (b.start || 0)
        : (workoutDay(a) ?? '') < (workoutDay(b) ?? '')
          ? -1
          : 1
    )

/** The exercise behind an entry and its name: the user's own as typed, a catalogue one in English. */
function exerciseFor(S: CsvState, id: string): { ex: Exercise | null; name: string } {
  const mine = (S.customEx || []).find(c => c && c.id === id)
  if (mine) return { ex: mine, name: mine.n || id }
  const ex = EXIDX[id] || null
  return { ex, name: ex ? capWords(ex.n) : id }
}

/**
 * Rows of the workout file. `from`/`to` limit it to a stretch of days. Only completed sets are
 * written, the way the history and the text export count them: an unticked set never happened.
 */
export function workoutRows(S: CsvState, { from = null, to = null }: CsvRange = {}): Cell[][] {
  const unit = S.unit === 'lb' ? 'lb' : 'kg'
  const rows: Cell[][] = []
  for (const w of workoutsIn(S, from, to)) {
    // Superset tags are random ids; in a spreadsheet 1, 2, 3 per workout reads better and says the same.
    const groups = new Map<string, number>()
    const end = (w.end ?? 0) > (w.start ?? 0) ? w.end : null
    const head: Cell[] = [workoutDay(w) ?? '', stamp(w.start), stamp(end), w.name || '', w.note || '']
    const first = rows.length
    for (const e of w.entries || []) entryRows(S, e, head, groups, unit, rows)
    for (const row of rows.slice(first)) row.push(offset(w.start), offset(end))
  }
  return rows
}

const pos = (v: unknown) => Number(v) > 0
const isCardioSet = (s: SetRow) => !pos(s.r) && (pos(s.min) || pos(s.speed))
const effortCells = (x: SetRow) => [x.rpe != null ? n(x.rpe) : '', x.rir != null ? n(x.rir) : '']
const setTypeOf = (s: SetRow) => (isWarmupRow(s) ? 'warmup' : isFailureSet(s) ? 'failure' : 'normal')

// A cardio set's cells: distance, seconds, incline and level, no load or reps.
function cardioCells(s: SetRow, no: number, type: string, unit: string): Cell[] {
  return [
    no,
    type,
    '',
    '',
    unit,
    '',
    '',
    '',
    distanceKm(s),
    n(Math.round((Number(s.min) || 0) * 60)),
    s.incline != null ? n(s.incline) : '',
    hasLevel(s) ? n(s.level) : ''
  ]
}

// A lifting set's cells (one side of a per-side set): load, reps or seconds, effort.
function liftCells(x: SetRow, no: number, type: string, side: string, unit: string): Cell[] {
  const timed = pos(x.sec) && !pos(x.r)
  return [
    no,
    type,
    side,
    n(x.w || 0),
    unit,
    timed ? '' : n(x.r || 0),
    ...effortCells(x),
    '',
    timed ? n(x.sec) : '',
    '',
    ''
  ]
}

// The rows of one exercise of a workout.
function entryRows(
  S: CsvState,
  e: Entry,
  head: Cell[],
  groups: Map<string, number>,
  unit: string,
  rows: Cell[][]
): void {
  const { ex, name } = exerciseFor(S, e.id)
  if (e.sg && !groups.has(e.sg)) groups.set(e.sg, groups.size + 1)
  const exCells: Cell[] = [name, e.id, ex?.bp || '', e.sg ? (groups.get(e.sg) ?? '') : '']
  let no = 0,
    noteLeft = e.note || ''
  // The entry's note rides on its first row only: the importer keeps one note per exercise.
  // A set's own note (core/set-notes.ts) on that set's row, its first one for a per-side set.
  // The tempo the set was done at (#572): its own, else the exercise's; blank without one.
  // The bands a set was done with (core/bands.ts), by name: "Red + Yellow"; blank without any.
  // The set's colour tag (core/set-tags.ts) on every row of that set, drops and sides too.
  let tagNow = ''
  const push = (cells: Cell[], setNote: string = '', tempo: string = '', bands: string = '') => {
    rows.push([...head, ...exCells, ...cells, noteLeft, setNote, tempo, bands, tagNow])
    noteLeft = ''
  }
  for (const s of e.sets || []) {
    if (!hasCompletedWork(s)) continue
    no++
    const type = setTypeOf(s)
    let setNote = setNoteOf(s)
    tagNow = setTagCell(s)
    if (isCardioSet(s)) {
      push(cardioCells(s, no, type, unit), setNote)
      continue
    }
    const one = (x: SetRow, side: string) => {
      if (side && !x.done) return
      // A carry or a sled (Reddit, #1011): its metres as distance_km, a load, no reps and no seconds.
      if (pos(x.m) && !pos(x.r) && !pos(x.sec)) {
        push(
          [no, type, side, n(x.w || 0), unit, '', ...effortCells(x), n(Math.round(Number(x.m)) / 1000), '', '', ''],
          setNote
        )
        setNote = ''
        return
      }
      const timed = pos(x.sec) && !pos(x.r)
      push(
        liftCells(x, no, type, side, unit),
        setNote,
        timed ? '' : tempoOf(e.target, s) || '',
        bandsCell(x.bands ? x : s, bandsOf(S))
      )
      setNote = ''
      // A drop-set's drops follow as rows of their own under the same set number.
      for (const d of dropsOf(x)) push([no, 'drop', side, n(d.w || 0), unit, n(d.r || 0), '', '', '', '', '', ''])
    }
    if (isSideSet(s)) {
      one(s.sides.L, 'L')
      one(s.sides.R, 'R')
    } else one(s, '')
  }
}

export const workoutsCSV = (S: CsvState, range?: CsvRange): string => csvText(WORKOUT_COLUMNS, workoutRows(S, range))

type BodyDay = { rs: Pick<Reading, 'w' | 'at'>[]; m: MeasurementEntry | null }

// Each day's weigh-ins and measurements inside the range.
function bodyDays(S: CsvState, from: string | null, to: string | null): Map<string, BodyDay> {
  const inside = (d: unknown): d is string => typeof d === 'string' && !!d && (!from || d >= from) && (!to || d <= to)
  const days = new Map<string, BodyDay>()
  const at = (d: string): BodyDay => {
    let v = days.get(d)
    if (!v) days.set(d, (v = { rs: [], m: null }))
    return v
  }
  for (const b of S.bodyweight || []) {
    const w = b?.w ?? 0
    if (!inside(b?.d) || !(w > 0)) continue
    // A day from before keeps its one row with the date alone, as it always had.
    at(b.d).rs = Array.isArray(b.ins) ? readingsOf(b) : [{ w, at: null }]
  }
  for (const m of S.measurements || []) if (inside(m?.d)) at(m.d).m = m
  return days
}

// The custom measurement fields the days use: the field's own name and unit where it still
// exists, else what the reading carries.
function customColumns(
  S: CsvState,
  days: Map<string, BodyDay>
): Map<string, { name: string; unit: string | undefined }> {
  const defs = new Map((S.customMeasurements || []).filter(c => c?.id).map(c => [c.id, c]))
  const custom = new Map<string, { name: string; unit: string | undefined }>()
  for (const v of days.values())
    for (const o of v.m?.other || []) {
      if (!o?.id || o.value == null || custom.has(o.id)) continue
      const def = defs.get(o.id)
      custom.set(o.id, { name: def?.name || o.name || 'Other', unit: def?.unit || o.unit })
    }
  return custom
}

/**
 * Body weight and measurements, one row per day, or per weigh-in on a day with several (#859):
 * the date cell then carries the time too ("2026-10-28 07:12", which every importer of ours and
 * any spreadsheet reads as a date), and the day's measurements sit on its first row. Weight in
 * the profile's unit (the header says which, so the importer needs no unit column), measurements
 * in centimetres the way they are stored, body fat in percent. Custom measurement fields get a
 * column each, under their own name with their unit in brackets and their values in it (#718;
 * core/measurements.ts customCsvColumn).
 */
export function bodyCSV(S: CsvState, { from = null, to = null }: CsvRange = {}): string {
  const unit = S.unit === 'lb' ? 'lb' : 'kg'
  const days = bodyDays(S, from, to)
  const fields = MEASUREMENT_FIELDS.filter(f => [...days.values()].some(v => v.m && v.m[f.key] != null))
  const custom = customColumns(S, days)
  const header = [
    'date',
    'weight_' + unit,
    ...fields.map(builtinCsvColumn),
    ...[...custom.values()].map(c => customCsvColumn(c.name, c.unit))
  ]
  const rows: Cell[][] = []
  for (const d of [...days.keys()].sort()) {
    const day = days.get(d)
    if (!day) continue
    const { rs, m } = day
    const meas = [
      ...fields.map(f => (m && m[f.key] != null ? n(m[f.key]) : '')),
      ...[...custom].map(([id, c]) => {
        const o = (m?.other || []).find(x => x?.id === id)
        return o?.value != null ? n(customDisplayValue(o.value, c.unit)) : ''
      })
    ]
    if (!rs.length) {
      rows.push([d, '', ...meas])
      continue
    }
    rs.forEach((r, i) => rows.push([r.at ? `${d} ${r.at}` : d, n(r.w), ...(i ? meas.map(() => '') : meas)]))
  }
  return csvText(header, rows)
}

/** What each file would hold, for the line under its button: workouts and sets, weigh-ins and measurements. */
export function csvCounts(
  S: CsvState,
  range?: CsvRange
): { workouts: number; sets: number; weighIns: number; measurements: number } {
  const from = range?.from,
    to = range?.to
  const inside = (d: unknown): boolean => typeof d === 'string' && !!d && (!from || d >= from) && (!to || d <= to)

  return {
    workouts: workoutsIn(S, from, to).length,
    sets: workoutRows(S, range).length,
    weighIns: (S.bodyweight || [])
      .filter(b => inside(b?.d) && (b.w ?? 0) > 0)
      .reduce((sum, b) => sum + Math.max(1, readingsOf(b).length), 0),
    measurements: (S.measurements || []).filter(m => inside(m?.d)).length
  }
}
