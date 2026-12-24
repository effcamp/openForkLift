// What v1.6.1 does to the measurements at each save, copied from that release as it was, but for the parts that only show them.
// It stands for every app that is not updated yet: measure-round.test.ts checks what such an app leaves of newer data.
// Don't change it.
// Canonical storage: lengths in cm, masses in kg, percentages and plain numbers as-is. A custom
// field's unit selects its display unit ('none' is a score or a count with no unit at all).
// Legacy fields without one still follow the profile's cm/in choice.
import type { CustomMeasurement, MeasurementEntry, Millis, OtherReading } from '../../model.ts'
import { textOf } from '../../text.ts'
import { isDay, noonOf } from '../../time.ts'

/** A unit a custom field can pick ('none': a score or a count). */
// Control characters, which a typed or imported text has no use for.
// oxlint-disable-next-line no-control-regex -- they are what it takes out
const CONTROL_BUT_NEWLINE = /[\u0000-\u0009\u000b-\u001f\u007f]/g

export type CustomUnit = 'cm' | 'in' | '%' | 'kg' | 'lb' | 'none'
/** A built-in field, or a custom one as enabledMeasurementFields lists it. */
export interface MeasurementField {
  key: string
  label: string
  group: string
  kind?: 'percent' | 'mmHg' | 'bpm'
  optional?: boolean
  /** The pair it is logged and charted with ('bp'). */
  pair?: string
  /** Its CSV column, when not the key in snake case. */
  csv?: string
  custom?: boolean
  unit?: string
}
export type { CustomMeasurement, MeasurementEntry, OtherReading } from '../../model.ts'
/** What these helpers read and write of the profile. */
export interface MeasurementState {
  measurements?: MeasurementEntry[]
  customMeasurements?: CustomMeasurement[]
  measurementEnabled?: string[] | null
  measureUnit?: unknown
  unit?: unknown
}
type Obj = Record<string, unknown>
type UnitField = { unit?: unknown; key?: unknown } | null | undefined

export const MEASUREMENT_FIELDS: readonly MeasurementField[] = [
  { key: 'neck', label: 'Neck', group: 'Torso' },
  { key: 'shoulders', label: 'Shoulders', group: 'Torso' },
  { key: 'chest', label: 'Chest', group: 'Torso' },
  { key: 'waist', label: 'Waist', group: 'Torso' },
  { key: 'hips', label: 'Hips', group: 'Torso' },
  { key: 'abdomen', label: 'Abdomen', group: 'Torso', optional: true },
  { key: 'upperArmLeft', label: 'Left upper arm', group: 'Arms' },
  { key: 'upperArmRight', label: 'Right upper arm', group: 'Arms' },
  { key: 'forearmLeft', label: 'Left forearm', group: 'Arms' },
  { key: 'forearmRight', label: 'Right forearm', group: 'Arms' },
  { key: 'wristLeft', label: 'Left wrist', group: 'Arms', optional: true },
  { key: 'wristRight', label: 'Right wrist', group: 'Arms', optional: true },
  { key: 'thighLeft', label: 'Left thigh', group: 'Legs' },
  { key: 'thighRight', label: 'Right thigh', group: 'Legs' },
  { key: 'calfLeft', label: 'Left calf', group: 'Legs' },
  { key: 'calfRight', label: 'Right calf', group: 'Legs' },
  { key: 'ankleLeft', label: 'Left ankle', group: 'Legs', optional: true },
  { key: 'ankleRight', label: 'Right ankle', group: 'Legs', optional: true },
  { key: 'bodyFat', label: 'Body fat', group: 'Other', kind: 'percent', optional: true },
  // Blood pressure (#313): a pair, systolic over diastolic in mmHg, logged and charted as one
  // reading, with the pulse beside it. Three stored keys, one switch (`pair`), never converted.
  {
    key: 'bpSys',
    label: 'Systolic',
    group: 'Health',
    kind: 'mmHg',
    optional: true,
    pair: 'bp',
    csv: 'bp_systolic_mmhg'
  },
  {
    key: 'bpDia',
    label: 'Diastolic',
    group: 'Health',
    kind: 'mmHg',
    optional: true,
    pair: 'bp',
    csv: 'bp_diastolic_mmhg'
  },
  { key: 'pulse', label: 'Resting pulse', group: 'Health', kind: 'bpm', optional: true, pair: 'bp', csv: 'pulse_bpm' }
]

export const MEASUREMENT_KEYS: readonly string[] = MEASUREMENT_FIELDS.map(f => f.key)
const BUILTIN = new Map(MEASUREMENT_FIELDS.map(f => [f.key, f]))
// The fixed unit of a built-in that is not a length: body fat's %, blood pressure's mmHg, pulse's bpm.
export const builtinUnit = (key: string | undefined): '%' | 'mmHg' | 'bpm' | null => {
  const k = key === undefined ? undefined : BUILTIN.get(key)?.kind
  return k === 'percent' ? '%' : k === 'mmHg' || k === 'bpm' ? k : null
}
// The keys of a pair, for the one switch and the one chart: 'bp' → bpSys, bpDia, pulse.
export const pairKeys = (pair: string): string[] => MEASUREMENT_FIELDS.filter(f => f.pair === pair).map(f => f.key)
export const BP_KEY = 'pair:bp'
// What a reading may be: blood pressure and a pulse a person can actually have.
const RANGE: Record<string, [number, number]> = { bpSys: [50, 260], bpDia: [30, 160], pulse: [25, 230] }
export const inMeasurementRange = (key: string, v: number): boolean => {
  const range = RANGE[key]
  return !range || (v >= range[0] && v <= range[1])
}
// A check-in's own note ("after the holidays", "cuff on the left arm"), shown in the history and
// the journal (lib/journal.ts).
export const MEASUREMENT_NOTE_MAX = 500
export const DEFAULT_MEASUREMENT_KEYS = MEASUREMENT_FIELDS.filter(f => !f.optional).map(f => f.key)

const round = (n: number): number => Math.round(n * 10) / 10
function valid(v: unknown, unit: string | null): number | null {
  if (v == null || v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n) || !(unit === '%' ? n >= 0 && n <= 100 : unit === 'none' ? n >= 0 : n > 0)) return null
  return unit === 'kg' || unit === 'lb'
    ? Math.round(n * 1000) / 1000
    : unit === 'mmHg' || unit === 'bpm'
      ? Math.round(n)
      : round(n)
}
export const CUSTOM_MEASUREMENT_UNITS: readonly CustomUnit[] = ['cm', 'in', '%', 'kg', 'lb', 'none']
const unitOf = (field: UnitField): CustomUnit | null => CUSTOM_MEASUREMENT_UNITS.find(u => u === field?.unit) ?? null
const withUnit = (field: UnitField): { unit?: CustomUnit } => {
  const unit = unitOf(field)
  return unit ? { unit } : {}
}
// What goes after the number: nothing for a unitless field.
export const measurementUnitLabel = (unit: string): string => (unit === 'none' ? '' : unit)
// A unit where 0 is a reading, not an empty field: 0 % or a score of 0.
export const zeroIsReading = (unit: string | null | undefined): boolean => unit === '%' || unit === 'none'
// Noon on the day, local time, where the series and new entries put a measurement.
const noonOn = (d: string): Millis => (isDay(d) ? noonOf(d) : NaN)

export function emptyMeasurement(date: string, custom: readonly CustomMeasurement[] = []): MeasurementEntry {
  // `other` goes after the fields, where it always was: the state's JSON keeps its key order.
  const entry = { d: date, t: noonOn(date) } as MeasurementEntry
  for (const key of MEASUREMENT_KEYS) entry[key] = null
  entry.other = custom.map(c => ({ id: c.id, name: c.name, value: null, ...withUnit(c) }))
  return entry
}

// Complete old or partial entries into the stable schema. Unknown custom values are preserved:
// a backup must not lose history merely because its custom-field definition is absent.
export function normalizeMeasurementEntry(raw: Obj = {}, custom: readonly CustomMeasurement[] = []): MeasurementEntry {
  const entry = emptyMeasurement(typeof raw.d === 'string' ? raw.d : '', custom)
  if (typeof raw.id === 'string' && raw.id) entry.id = raw.id
  entry.t = Number.isFinite(Number(raw.t)) ? Number(raw.t) : entry.t
  for (const key of MEASUREMENT_KEYS) entry[key] = valid(raw[key], builtinUnit(key))
  const note =
    typeof raw.note === 'string' ? raw.note.replace(CONTROL_BUT_NEWLINE, ' ').trim().slice(0, MEASUREMENT_NOTE_MAX) : ''
  if (note) entry.note = note

  const known = new Map(custom.map(c => [c.id, c]))
  const seen = new Set<unknown>()
  const others: unknown[] = Array.isArray(raw.other) ? raw.other : []
  entry.other = others
    .map((item): OtherReading | null => {
      const o = item as Obj | null
      if (!o?.id || seen.has(o.id)) return null
      seen.add(o.id)
      const field = typeof o.id === 'string' ? known.get(o.id) : undefined
      const unit = unitOf(o) || unitOf(field)
      return {
        id: textOf(o.id),
        name: textOf(field?.name || o.name || 'Other'),
        value: valid(o.value, unit),
        ...withUnit({ unit })
      }
    })
    .filter(o => o !== null)
  for (const c of custom) if (!seen.has(c.id)) entry.other.push({ id: c.id, name: c.name, value: null, ...withUnit(c) })
  return entry
}

// Fold a second entry for a date into the first. The later reading wins per field, but a field
// it left empty keeps the earlier value — two partial rows on one date are two halves of the
// same check-in, not a reason to throw one away.
function mergeMeasurementEntries(a: MeasurementEntry, b: MeasurementEntry): MeasurementEntry {
  const entry: MeasurementEntry = { ...a, t: b.t }
  for (const key of MEASUREMENT_KEYS) entry[key] = b[key] ?? a[key]
  if (b.note || a.note) entry.note = b.note || a.note
  const other = new Map((a.other ?? []).map(o => [o.id, o]))
  for (const o of b.other ?? []) {
    const prev = other.get(o.id)
    // An empty later reading must not replace the unit attached to the value we keep.
    other.set(o.id, prev && o.value == null ? { ...prev, name: o.name } : o)
  }
  entry.other = [...other.values()]
  return entry
}

export function normalizeMeasurementsState<S extends MeasurementState>(state: S): S {
  const rawCustom: unknown[] = Array.isArray(state.customMeasurements) ? state.customMeasurements : []
  const ids = new Set<string>()
  const custom = rawCustom
    .map((item): CustomMeasurement | null => {
      const c = item as Obj | null
      if (!c?.id || !textOf(c.name || '').trim() || ids.has(textOf(c.id))) return null
      const id = textOf(c.id)
      ids.add(id)
      return { id, name: textOf(c.name).trim().slice(0, 60), enabled: c.enabled !== false, ...withUnit(c) }
    })
    .filter(c => c !== null)
  state.customMeasurements = custom

  const enabled: unknown[] = Array.isArray(state.measurementEnabled)
    ? state.measurementEnabled
    : DEFAULT_MEASUREMENT_KEYS
  state.measurementEnabled = [
    ...new Set(enabled.filter((k): k is string => typeof k === 'string' && MEASUREMENT_KEYS.includes(k)))
  ]
  const rawEntries: unknown[] = Array.isArray(state.measurements) ? state.measurements : []
  const entries = rawEntries
    .filter(
      (e): e is Obj & { d: string } =>
        !!e && typeof e === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(textOf((e as Obj).d || ''))
    )
    .map(e => normalizeMeasurementEntry(e, custom))
    .sort((a, b) => a.d.localeCompare(b.d) || a.t - b.t)

  // One entry per date is what the logging form enforces and what every reader assumes — the
  // history keys on the date, editing looks up by it and deleting filters by it. State that
  // never went through the form (an imported backup, two devices that each logged one) can still
  // carry two rows for a day, so they are folded here rather than left to surface as a
  // duplicate React key and an edit that silently drops the other row.
  state.measurements = onePerDay(entries)
  return state
}

/** Two entries of one day as the one they make: they are kept apart until the day is edited. The very same list when there
    are none. */
export function onePerDay(entries: MeasurementEntry[]): MeasurementEntry[] {
  const byDate = new Map<string, MeasurementEntry>()
  for (const entry of entries) {
    const prev = byDate.get(entry.d)
    byDate.set(entry.d, prev ? mergeMeasurementEntries(prev, entry) : entry)
  }
  return byDate.size === entries.length ? entries : [...byDate.values()]
}
