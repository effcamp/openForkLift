// Canonical storage: lengths in cm, masses in kg, percentages and plain numbers as-is. A custom
// field's unit selects its display unit ('none' is a score or a count with no unit at all).
// Legacy fields without one still follow the profile's cm/in choice.
import type { CustomMeasurement, ISODate, MeasurementEntry, Millis, OtherReading } from './model.ts'
import { textOf } from './text.ts'
import { DAY_MS, isDay, noonOf } from './time.ts'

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
export type { CustomMeasurement, MeasurementEntry, OtherReading } from './model.ts'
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
  { key: 'upperArmLeft', label: 'Left upper arm, relaxed', group: 'Arms' },
  { key: 'upperArmRight', label: 'Right upper arm, relaxed', group: 'Arms' },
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

// The flexed upper arms came later (#552). A version that does not know a built-in field drops it from every day at its next
// save, but leaves the custom fields alone. So these are kept as custom fields with ids of their own, and shown as built-in ones.
export const FLEXED_ARM_FIELDS: readonly MeasurementField[] = [
  { key: 'other:upperArmFlexedLeft', label: 'Left upper arm, flexed', group: 'Arms', custom: true },
  { key: 'other:upperArmFlexedRight', label: 'Right upper arm, flexed', group: 'Arms', custom: true }
]
const FLEXED = new Map(FLEXED_ARM_FIELDS.map(f => [f.key.slice(6), f]))
/** Whether a custom field is one of the app's own (FLEXED_ARM_FIELDS): it is not renamed, deleted or given a unit. */
export const isOwnField = (id: string): boolean => FLEXED.has(id)
/** Whether the form asks for a built-in field. A flexed arm that nobody switched on or off goes with the relaxed one. */
export function isFieldOn(state: MeasurementState, key: string): boolean {
  const enabled = state.measurementEnabled ?? DEFAULT_MEASUREMENT_KEYS
  if (!key.startsWith('other:')) return enabled.includes(key)
  const said = state.customMeasurements?.find(c => c.id === key.slice(6))
  return said ? said.enabled !== false : enabled.includes(key.replace('other:', '').replace('Flexed', ''))
}
/** The built-in fields and those kept as custom ones, in the order they are shown. */
export const SHOWN_FIELDS: readonly MeasurementField[] = MEASUREMENT_FIELDS.flatMap(f =>
  f.key === 'upperArmRight' ? [f, ...FLEXED_ARM_FIELDS] : [f]
)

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
const LB_PER_KG = 2.2046226218
export const CUSTOM_MEASUREMENT_UNITS: readonly CustomUnit[] = ['cm', 'in', '%', 'kg', 'lb', 'none']
const unitOf = (field: UnitField): CustomUnit | null => CUSTOM_MEASUREMENT_UNITS.find(u => u === field?.unit) ?? null
const withUnit = (field: UnitField): { unit?: CustomUnit } => {
  const unit = unitOf(field)
  return unit ? { unit } : {}
}
const unitKind = (unit: string | null): string =>
  unit === '%' ? 'percent' : unit === 'none' ? 'none' : unit === 'kg' || unit === 'lb' ? 'mass' : 'length'
// What goes after the number: nothing for a unitless field.
export const measurementUnitLabel = (unit: string): string => (unit === 'none' ? '' : unit)
// A unit where 0 is a reading, not an empty field: 0 % or a score of 0.
export const zeroIsReading = (unit: string | null | undefined): boolean => unit === '%' || unit === 'none'
// Noon on the day, local time, where the series and new entries put a measurement.
const noonOn = (d: string): Millis => (isDay(d) ? noonOf(d) : NaN)

// The unit lengths are shown in: the body-measurement sheet's own choice (`measureUnit`, #932),
// else the one that goes with the weight unit (lb → in). Someone weighing in pounds may still
// measure their waist in centimetres. Readings are stored in cm either way.
export const lengthUnitOf = (S: { measureUnit?: unknown; unit?: unknown } | null | undefined): 'cm' | 'in' =>
  S?.measureUnit === 'cm' || S?.measureUnit === 'in' ? S.measureUnit : S?.unit === 'lb' ? 'in' : 'cm'
// `unit`: a length unit (lengthUnitOf), or the profile's kg/lb as older callers pass it.
export const measurementUnit = (unit: string | null | undefined, field: UnitField): string =>
  builtinUnit(typeof field?.key === 'string' ? field.key : undefined) ||
  unitOf(field) ||
  (unit === 'lb' || unit === 'in' ? 'in' : 'cm')
export const toMeasurementDisplay = (
  value: number | null | undefined,
  unit: string | null | undefined,
  field: UnitField
): number | null => {
  if (value == null) return null
  const display = measurementUnit(unit, field)
  return round(display === 'in' ? value / 2.54 : display === 'lb' ? value * LB_PER_KG : value)
}
export const fromMeasurementDisplay = (
  value: unknown,
  unit: string | null | undefined,
  field: UnitField
): number | null => {
  const display = measurementUnit(unit, field)
  return valid(
    display === 'in' && value != null
      ? Number(value) * 2.54
      : display === 'lb' && value != null
        ? Number(value) / LB_PER_KG
        : value,
    display
  )
}

// A unit change can convert cm/in or kg/lb, but cannot turn recorded lengths into percentages.
// An empty custom field may still choose any type. Readings keep a unit for orphaned backups.
export function customMeasurementUnits(
  field: CustomMeasurement,
  entries: readonly MeasurementEntry[] = []
): readonly CustomUnit[] {
  const logged = entries.flatMap(e => e.other ?? []).filter(o => o.id === field.id && o.value != null)
  if (!logged.length) return CUSTOM_MEASUREMENT_UNITS
  const kinds = [...new Set(logged.map(o => unitKind(unitOf(o) || unitOf(field))))]
  return CUSTOM_MEASUREMENT_UNITS.filter(unit => kinds.every(kind => kind === unitKind(unit)))
}

// The empty rows of a day, one for each custom field. The app's own fields get theirs with the first reading: they turn up by
// themselves, and a row in every old day would send all of those as edited, over what another device changed there.
const rowsFor = (custom: readonly CustomMeasurement[]): OtherReading[] =>
  custom.filter(c => !isOwnField(c.id)).map(c => ({ id: c.id, name: c.name, value: null, ...withUnit(c) }))

export function emptyMeasurement(date: string, custom: readonly CustomMeasurement[] = []): MeasurementEntry {
  // `other` goes after the fields, where it always was: the state's JSON keeps its key order.
  const entry = { d: date, t: noonOn(date) } as MeasurementEntry
  for (const key of MEASUREMENT_KEYS) entry[key] = null
  entry.other = rowsFor(custom)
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
  entry.other.push(...rowsFor(custom.filter(c => !seen.has(c.id))))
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
  // Once one of them has a reading the profile says what it is called, for the versions that know it as any custom field.
  const shown = Array.isArray(state.measurementEnabled) ? state.measurementEnabled : null
  const others = Array.isArray(state.measurements) ? state.measurements.flatMap(e => e?.other ?? []) : []
  for (const [id, f] of FLEXED)
    if (!ids.has(id) && others.some(o => o?.id === id && o.value != null))
      custom.push({ id, name: f.label, enabled: isFieldOn({ measurementEnabled: shown }, f.key) })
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

export function measurementValue(entry: MeasurementEntry | null | undefined, key: string): number | null {
  if (!entry) return null
  if (!key.startsWith('other:')) return valid(entry[key], builtinUnit(key))
  const row = (entry.other ?? []).find(o => o.id === key.slice(6))
  return valid(row?.value, unitOf(row))
}

// Order comes from SHOWN_FIELDS, not from measurementEnabled: that array is a set the
// toggles append to, so reading it in stored order would move a field to the end of the logging
// form the moment you switched it off and on again, interleaving the Torso/Arms/Legs groups.
export function enabledMeasurementFields(state: MeasurementState): MeasurementField[] {
  const builtins = SHOWN_FIELDS.filter(f => isFieldOn(state, f.key))
  const custom = (state.customMeasurements ?? [])
    .filter(c => c.enabled !== false && !isOwnField(c.id))
    .map(c => ({ key: 'other:' + c.id, label: c.name, group: 'Other', custom: true, ...withUnit(c) }))
  return [...builtins, ...custom]
}

/** One point of a measurement chart. */
export interface MeasurementPoint {
  t: Millis
  d: ISODate
  y: number | null
}

export function measurementSeries(
  state: MeasurementState,
  key: string,
  range: number = 0,
  now: Millis = Date.now()
): MeasurementPoint[] {
  // A range of days back from now, as instants: the series is drawn at noon of each day.
  const cutoff = range ? now - range * DAY_MS : -Infinity
  const unit = lengthUnitOf(state)
  // One of the app's own is a length, whatever unit a version that takes it for any custom field gave it.
  const own = isOwnField(key.slice(6))
  const field: UnitField & { id?: string } =
    key.startsWith('other:') && !own
      ? ((state.customMeasurements ?? []).find(c => c.id === key.slice(6)) ?? { key })
      : { key }
  return (state.measurements ?? [])
    .map((entry): MeasurementPoint | null => {
      const raw = measurementValue(entry, key)
      const at = noonOn(entry.d)
      if (raw == null || at < cutoff) return null
      const stored = key.startsWith('other:') ? entry.other?.find(o => o.id === key.slice(6)) : null
      // An incomplete backup may retain a reading without its custom definition.
      const displayField = own || unitOf(field) ? field : { ...field, ...withUnit(stored) }
      if (stored && unitKind(unitOf(stored) || unitOf(field)) !== unitKind(unitOf(displayField))) return null
      return { t: at, d: entry.d, y: toMeasurementDisplay(raw, unit, displayField) }
    })
    .filter(p => p !== null)
}

export function latestMeasurement(
  state: MeasurementState,
  key: string
): { entry: MeasurementEntry; value: number } | null {
  const all = state.measurements ?? []
  for (let i = all.length - 1; i >= 0; i--) {
    const entry = all[i]
    const value = measurementValue(entry, key)
    if (entry && value != null) return { entry, value }
  }
  return null
}

export function measurementEntryHasValues(entry: Partial<MeasurementEntry> | null | undefined): boolean {
  return (
    MEASUREMENT_KEYS.some(k => valid(entry?.[k], builtinUnit(k)) != null) ||
    (entry?.other ?? []).some(o => valid(o.value, unitOf(o)) != null)
  )
}

// ---- CSV columns (lib/export-csv.ts bodyCSV) ----
// A built-in field is a fixed snake_case column in cm (body fat in percent). A custom field's
// column is its name with its unit in brackets, "Muscle ratio (%)", its values in that unit; a
// legacy field without a unit stores cm, so its column says cm. A unitless field is its bare name.
export const builtinCsvColumn = (f: MeasurementField): string =>
  f.csv || (f.kind === 'percent' ? 'body_fat_percent' : f.key.replace(/[A-Z]/g, c => '_' + c.toLowerCase()) + '_cm')
export const customCsvColumn = (name: string, unit: string | null | undefined): string =>
  unit === 'none' ? name : `${name} (${unitOf({ unit }) || 'cm'})`
// Whether readings in `a` can be shown in `b` (cm and in, kg and lb), with a legacy field's
// missing unit counting as a length.
export const sameMeasurementKind = (a: unknown, b: unknown): boolean =>
  unitKind(unitOf({ unit: a })) === unitKind(unitOf({ unit: b }))
// A custom reading as the field shows it: in the field's unit, or cm for a legacy field.
export const customDisplayValue = (value: number | null, unit: unknown): number | null =>
  unitOf({ unit }) ? toMeasurementDisplay(value, 'kg', { unit }) : value

// ---- Blood pressure as one reading (#313) ----
/** The day's blood pressure as { sys, dia, pulse } (any may be null), or null when it has none. */
/** A day's blood pressure. */
export interface BloodPressure {
  sys: number | null
  dia: number | null
  pulse: number | null
}

export function bpOf(entry: MeasurementEntry | null | undefined): BloodPressure | null {
  if (!entry) return null
  const sys = measurementValue(entry, 'bpSys')
  const dia = measurementValue(entry, 'bpDia')
  const pulse = measurementValue(entry, 'pulse')
  return sys != null || dia != null || pulse != null ? { sys, dia, pulse } : null
}
/** "128/82" (or one half with a dash for the other), '' for none. */
export const bpText = (bp: Partial<BloodPressure> | null | undefined): string =>
  bp && (bp.sys != null || bp.dia != null) ? `${bp.sys ?? '–'}/${bp.dia ?? '–'}` : ''
/** The two series of the blood-pressure chart, in the range: { sys, dia } of { t, d, y }. */
export function bpSeries(
  state: MeasurementState,
  range: number = 0,
  now: Millis = Date.now()
): { sys: MeasurementPoint[]; dia: MeasurementPoint[] } {
  return { sys: measurementSeries(state, 'bpSys', range, now), dia: measurementSeries(state, 'bpDia', range, now) }
}
/**
 * Why a blood-pressure reading cannot be saved, or null: both halves or neither, systolic above
 * diastolic, and numbers a person can have. Values as typed (mmHg, bpm).
 */
export function bpProblem({
  sys = null,
  dia = null,
  pulse = null
}: Partial<BloodPressure> = {}): 'pair' | 'range' | 'order' | 'pulse' | null {
  if ((sys == null) !== (dia == null)) return 'pair'
  if (sys != null && dia != null && (!inMeasurementRange('bpSys', sys) || !inMeasurementRange('bpDia', dia)))
    return 'range'
  if (sys != null && dia != null && sys <= dia) return 'order'
  if (pulse != null && !inMeasurementRange('pulse', pulse)) return 'pulse'
  return null
}
