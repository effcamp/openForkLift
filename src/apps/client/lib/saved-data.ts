/* What is read from outside the running app (the copy saved on this device, the phone's file, a
   copy kept aside, a backup, the records the server sends) checked against the shapes the app
   reads (#186), so that one broken piece cannot take every screen down.

   The check is loose on purpose. It asks only for what a reader breaks on or miscounts with: a list
   that is a list, a day that is text, a weight that is a number. Fields it does not know pass as
   they are (a newer app may have written them), switches are not checked (readers only ask whether
   they are set), and no number is judged. Data that fits comes back as the very same object, so
   nothing is copied, no key changes place and no record looks edited to the sync.

   A record that does not fit is mended: a number saved as text becomes the number, a field or row
   that cannot be read is taken out, a list that is missing becomes an empty one. Only a record with
   nothing left to stand on (no day, no id) is left out. The original of each record that lost
   something is handed back, for lib/set-aside.ts to keep.

   Zod Mini, not Zod: the API's own schemas (src/services/api/trpc) bring all of Zod with them, some 98 KB gzipped
   against 7. They describe calls, not the profile, whose records the server stores as they come.
   The types at the end tie these schemas to types/model.ts instead. */
import * as z from 'zod/mini'
import { itemsOf, listOf, namesIn, placeOf } from './profile-records.ts'
import { type PROFILE, declared, isList, isMany, isMapped } from '@forklift/core/synced'
import { isDay } from '@forklift/core/time'
import type { TimedRecord } from './edit-list.ts'
import type {
  CustomMeasurement,
  EquipProfile,
  ExCfg,
  Exercise,
  MeasurementEntry,
  Queue,
  Rotation,
  Routine,
  SetRow,
  State,
  Workout
} from '@forklift/core/model'
import type { StoredReading } from '@forklift/core/weigh-ins'

// Zod compiles its checks with `new Function` where it can; the web app's Content-Security-Policy
// forbids that, and only trying it is reported in the console.
z.config({ jitless: true })

// ------------------------------------------------------------------ the shapes --

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

const num = z.optional(z.nullable(z.number()))
const text = z.optional(z.nullable(z.string()))
const texts = z.optional(z.nullable(z.array(z.string())))
const id = z.union([z.string(), z.number()])
const obj = z.looseObject({})
const maybeObj = z.optional(z.nullable(obj))
const map = z.optional(z.nullable(z.record(z.string(), z.unknown())))

/* A history has some 12,000 set rows, nearly all of them nothing but numbers and switches, and Zod
   looks every field of the schema up in each. So a flat object is first looked over by its own few
   keys; `schema` is asked only about one that holds a list or an object, or does not pass. */
function flatFirst<T extends z.ZodMiniObject>(schema: T): T {
  const shape = schema._zod.def.shape
  // What a field may be when it is not null: text, a number, or ('object') a list or an object.
  const types = new Map(
    Object.entries(shape).map(([k, s]) => [k, s === num ? 'number' : s === text ? 'string' : 'object'])
  )
  const passes = (o: unknown) => {
    if (!isObj(o)) return false
    for (const k in o) {
      const v = o[k]
      if (v === null || v === undefined) continue
      const type = typeof v
      if (type === 'object' || (types.get(k) ?? type) !== type) return false
    }
    return true
  }
  const check = z.check(ctx => {
    if (passes(ctx.value)) return
    const r = z.safeParse(schema, ctx.value)
    if (!r.success) for (const i of r.error.issues) ctx.issues.push({ ...i, path: [...i.path], input: undefined })
  })
  const flat: unknown = z.unknown().check(check)
  return flat as T
}

const rowFields = {
  w: num,
  r: num,
  sec: num,
  m: num,
  min: num,
  speed: num,
  km: num,
  incline: num,
  level: num,
  rir: num,
  rpe: num,
  rpeFrom: num,
  restSec: num,
  at: num,
  note: text,
  drops: z.optional(z.nullable(z.array(z.looseObject({ w: num, r: num })))),
  clusters: z.optional(z.nullable(z.array(z.looseObject({ r: num, restSec: num }))))
}
const side = z.looseObject(rowFields)
const row = flatFirst(
  z.looseObject({ ...rowFields, sides: z.optional(z.nullable(z.looseObject({ L: side, R: side }))) })
)

const cfgFields = {
  sets: num,
  reps: num,
  repsMin: num,
  repsMax: num,
  sec: num,
  m: num,
  min: num,
  speed: num,
  weight: num,
  restSec: num,
  countInSec: num,
  note: text,
  rpeTarget: num,
  backoffSets: z.optional(z.nullable(z.looseObject({ sets: num, pct: num, reps: num }))),
  subs: texts,
  subCfg: map,
  warmupRows: z.optional(z.nullable(z.array(z.looseObject({ wp: num, w: num, r: num })))),
  pyramid: z.optional(z.nullable(z.array(z.union([z.number(), z.string()])))),
  intensifier: maybeObj
}
const cfg = flatFirst(z.looseObject(cfgFields))

const entry = z.looseObject({
  id,
  sets: z.array(row),
  n: text,
  note: text,
  topW: num,
  cut: num,
  target: z.optional(z.nullable(cfg)),
  planned: z.optional(z.nullable(cfg)),
  optional: z.optional(
    z.nullable(
      z.looseObject({
        at: num,
        sets: z.array(row),
        lighter: z.optional(z.nullable(z.array(z.looseObject({ w: num, from: num }))))
      })
    )
  )
})
const workout = z.looseObject({
  // The oldest imports have no id; they are told apart by day and start (packages/db/records.ts).
  id: z.optional(z.nullable(id)),
  d: z.string(),
  start: num,
  end: num,
  name: text,
  note: text,
  bw: num,
  vol: num,
  short: num,
  routineIds: texts,
  prs: texts,
  media: z.optional(z.nullable(z.array(z.unknown()))),
  entries: z.array(entry)
})
const routine = z.looseObject({
  id,
  name: text,
  folder: text,
  ex: z.array(z.looseObject({ ...cfgFields, id }))
})
const exercise = z.looseObject({ id, n: text, sm: texts, st: texts, kit: texts, desc: text })
// One reading; the days they make are worked out (core/weigh-ins.ts). The trend counts the days between them, so text that is
// no day of the calendar is as good as none.
const weighIn = z.looseObject({
  id,
  d: z.string().check(z.refine(isDay)),
  w: z.number(),
  at: text,
  t: num,
  src: text,
  sid: text,
  seen: z.optional(z.nullable(z.looseObject({ t: num, kg: num }))),
  body: z.optional(z.nullable(z.record(z.string(), num)))
})
const measurement = z.looseObject({
  id: z.optional(id),
  d: z.string(),
  t: num,
  note: text,
  other: z.optional(z.nullable(z.array(z.looseObject({ id, value: num }))))
})
const gymCard = z.looseObject({ id, label: text, value: text })
const equipProfile = z.looseObject({ id, name: text, equipment: texts, machines: texts, kit: texts })

type Schema = z.core.$ZodType
const LISTS: Record<string, Schema> = {
  workouts: workout,
  routines: routine,
  customEx: exercise,
  bodyweight: weighIn,
  measurements: measurement,
  gymCards: gymCard,
  equipProfiles: equipProfile
}
// Of a list that says no more, each item has an id.
const listed = z.looseObject({ id })

// One value of a map. Most are objects that say when they were written.
const stamped = z.nullable(z.looseObject({ _ts: num }))
const MAP_SCHEMAS = {
  exNotes: z.nullable(z.string()),
  exShownName: z.nullable(z.string()),
  barWeights: z.nullable(z.number()),
  exAliases: z.nullable(z.array(z.string())),
  // A bare id in the first builds.
  balanceOverrides: z.union([z.string(), stamped]),
  // A bare weight in some old backups; the readers pass over it.
  exWeights: z.union([z.number(), z.nullable(z.looseObject({ w: num }))]),
  measureSpots: z.nullable(z.looseObject({ _ts: num, note: text })),
  measureRounds: z.nullable(
    z.looseObject({
      _ts: num,
      picked: z.array(z.string()),
      spots: z.record(z.string(), z.looseObject({ tries: z.optional(z.array(z.number())) }))
    })
  ),
  planSince: z.nullable(z.number()),
  dailyFormOn: z.nullable(z.boolean()),
  nightHours: z.nullable(z.number())
}
const MAP_VALUES: Record<string, Schema> = MAP_SCHEMAS

const queue = z.nullable(
  z.looseObject({ ids: z.array(z.string()), from: z.optional(z.nullable(z.record(z.string(), num))) })
)
const rotation = z.nullable(z.looseObject({ sequence: z.array(z.string()) }))
const customMeasurements = z.nullable(z.array(z.looseObject({ id: z.string(), name: text })))
const SETTINGS: Record<string, Schema> = {
  _ts: num,
  // The running workout gets its day when it is finished, if it has none.
  active: z.nullable(z.extend(workout, { d: text })),
  unit: z.optional(z.enum(['kg', 'lb'])),
  theme: text,
  themeBackground: text,
  themeAccent: text,
  accent: text,
  accentCustom: text,
  restSec: num,
  compoundRestSec: num,
  restPauseSec: num,
  shortMin: num,
  warmupRestSec: num,
  nextRestSec: num,
  weekStart: num,
  wdec: num,
  targetW: num,
  birthYear: num,
  heightCm: num,
  heartZones: maybeObj,
  resetAt: num,
  week: z.nullable(z.record(z.string(), z.optional(z.nullable(z.union([z.string(), z.array(z.string())]))))),
  dayPlan: map,
  weekApart: map,
  favEx: texts,
  rulesOff: texts,
  timersOff: texts,
  measurementEnabled: texts,
  customMeasurements,
  rotation,
  queue,
  programme: maybeObj,
  reminder: maybeObj,
  foodReminders: maybeObj,
  wc: maybeObj,
  hints: maybeObj,
  prefs: maybeObj,
  unitSet: z.optional(z.nullable(z.looseObject({ at: num }))),
  barDefaults: map,
  // What versions before the lists (lib/edit-list.ts) kept in the profile: an old save or backup may still have it.
  deleted: map,
  edited: map,
  undone: map,
  resetIds: map
}

// ----------------------------------------------------------------- the mending --

type Path = readonly PropertyKey[]

/** What one value became: `lost` when something was taken out, and `gone` when nothing is left. */
interface Mended {
  value: unknown
  changed: boolean
  lost: boolean
  gone: boolean
  why: string
}

/* A union reports one problem, at its own place, with each branch's problems inside. The branch meant
   is the one that took the value itself and only found something wrong further in. */
type Issue = z.core.$ZodIssue
const inside = (issues: readonly Issue[]): Issue[] =>
  issues.flatMap(i => {
    if (i.code !== 'invalid_union') return [i]
    const meant = i.errors.find(e => e.length > 0 && e.every(x => x.path.length > 0))
    return meant ? inside(meant).map(x => ({ ...x, path: [...i.path, ...x.path] })) : [i]
  })

const at = (v: unknown, path: Path): unknown => path.reduce<unknown>((o, k) => (o as Obj | null)?.[k as string], v)
const asNumber = (v: unknown) => (typeof v === 'string' && v.trim() ? Number(v) : NaN)

const GONE = Symbol('gone')

// One problem mended in `v`: a number written as text becomes the number, anything else broken
// is taken out (`out.lost`). The value again (a new one when the whole of it was the number), or
// GONE when the whole of it has to go.
function fixIssue(v: unknown, issue: Issue, out: Mended): unknown {
  let path: Path = issue.path
  const bad = at(v, path)
  const n = issue.code === 'invalid_type' && issue.expected === 'number' ? asNumber(bad) : NaN
  // Asked for and not there: a list starts empty, anything else takes what holds it along.
  const missing = path.length > 0 && bad === undefined
  if (missing && !(issue.code === 'invalid_type' && issue.expected === 'array')) path = path.slice(0, -1)
  if (!path.length) return Number.isFinite(n) ? n : GONE
  const parent = at(v, path.slice(0, -1)) as Obj | unknown[] | undefined
  const key = path.at(-1) as string
  if (!parent) return v // went with an earlier one
  if (Number.isFinite(n)) (parent as Obj)[key] = n
  else {
    out.lost = true
    if (Array.isArray(parent)) parent.splice(Number(key), 1)
    else if (missing && path === issue.path) parent[key] = []
    else Reflect.deleteProperty(parent, key)
  }
  return v
}

/** `value` made to fit `schema`, one problem at a time; the caller's object is never changed. */
function mend(schema: Schema, value: unknown): Mended {
  let found = z.safeParse(schema, value)
  const out: Mended = { value, changed: false, lost: false, gone: false, why: '' }
  if (found.success) return out
  const first = inside(found.error.issues)[0]
  if (first)
    out.why = (first.path.join('.') || 'value') + ': ' + (first.code === 'invalid_type' ? first.expected : first.code)
  out.changed = true
  let v = structuredClone(value)
  while (!found.success) {
    // Rows taken out of a list move the ones after them, so the last problem goes first.
    for (const issue of inside(found.error.issues).reverse()) {
      const fixed = fixIssue(v, issue, out)
      if (fixed === GONE) return { ...out, value: undefined, lost: true, gone: true }
      v = fixed
    }
    found = z.safeParse(schema, v)
  }
  out.value = v
  return out
}

// ----------------------------------------------------------------- the profile --

/** A record that did not fit, or a whole list or map when that was not one. */
export interface Broken {
  /** The record's key in the sync (lib/edit-list.ts); for a whole field, what its keys start with. */
  key: string
  /** The whole list or map. */
  whole?: boolean
  /** As it was read. */
  data: unknown
  /** The first thing wrong with it. */
  why: string
  /** Something was taken out. False when every value is still there, only mended. */
  lost: boolean
  /** Nothing of it is left in the copy. */
  gone: boolean
}

/** What the sync's keys of a list's or a map's records start with; null for a setting. */
function keysOf(field: string): string | null {
  const d = declared(field)
  if (!isMany(d)) return null
  const { kind, prefix } = namesIn(field, d)
  return kind + ':' + prefix
}

/** What a setting has to be that says nothing here: its default tells a number from a text. */
function settingSchema(field: string): Schema | undefined {
  if (Object.hasOwn(SETTINGS, field)) return SETTINGS[field]
  const d = declared(field)
  const type = d && 'setting' in d ? typeof d.setting : ''
  return type === 'number' ? num : type === 'string' ? text : undefined
}

// A top-level setting, mended or taken out.
function checkSetting(field: string, value: unknown, out: Obj, broken: Broken[]): void {
  const schema = settingSchema(field)
  const m = schema && mend(schema, value)
  if (!m?.changed) return
  if (m.gone) Reflect.deleteProperty(out, field)
  else out[field] = m.value
  broken.push({ key: 'setting:' + field, data: value, why: m.why, lost: m.lost, gone: m.gone })
}

// A list of records, each row mended or taken out.
function checkList(field: string, value: unknown[], out: Obj, broken: Broken[]): void {
  const d = declared(field)
  const schema = LISTS[field] ?? listed
  const kind = namesIn(field, isList(d) ? d : undefined).kind + ':'
  const items = itemsOf(field, value, out)
  const all = items.map(({ id: name, data }) => ({ id: name, data, m: mend(schema, data) }))
  if (!all.some(x => x.m.changed)) return
  for (const { id: name, data, m } of all)
    if (m.changed) broken.push({ key: kind + name, data, why: m.why, lost: m.lost, gone: m.gone })
  const left = all.flatMap(x => (x.m.gone ? [] : [{ id: x.id, data: x.m.value }]))
  const list = listOf(field, left, out)
  out[field] = list
  if (isList(d) && d.days) return // each says its own name
  // Some rows are named by their place, or by how many came before of the same name (itemsOf). One
  // left out gives those after it another name: as far as the sync goes, both names are mended.
  itemsOf(field, list).forEach((now, i) => {
    const was = left[i]
    if (!was || was.id === now.id) return
    for (const name of [was.id, now.id])
      broken.push({ key: kind + name, data: was.data, why: 'renamed', lost: false, gone: true })
  })
}

// A keyed map of records, each value mended or taken out; copied only when one is.
function checkMap(field: string, value: Obj, prefix: string, out: Obj, broken: Broken[]): void {
  const schema = MAP_VALUES[field] ?? stamped
  let copy: Obj | null = null
  for (const [key, v] of Object.entries(value)) {
    const m = mend(schema, v)
    if (!m.changed) continue
    copy ??= { ...value }
    if (m.gone) Reflect.deleteProperty(copy, key)
    else copy[key] = m.value
    broken.push({ key: prefix + key, data: v, why: m.why, lost: m.lost, gone: m.gone })
  }
  if (copy) out[field] = copy
}

/** A copy of the profile with every record the app cannot read mended or left out. The very same
    object when all of it fits. A field left out is the caller's to fill (the store's DEF). */
export function checkProfile<S extends object>(doc: S): { state: S; broken: Broken[] } {
  const broken: Broken[] = []
  const out: Obj = { ...(doc as Obj) }
  for (const [field, value] of Object.entries(doc)) {
    const d = declared(field)
    const [prefix, inList] = [keysOf(field), isList(d)]
    if (prefix === null) checkSetting(field, value, out, broken)
    else if (value === undefined) continue
    // A version from before this list was declared took its records for entries of a map (packages/db/records.ts).
    else if (isList(d) && d.list === true && isObj(value)) {
      out[field] = Object.values(value)
      checkList(field, out[field] as unknown[], out, broken)
    } else if (inList ? !Array.isArray(value) : !isObj(value)) {
      out[field] = inList ? [] : {}
      const why = inList ? 'value: array' : 'value: object'
      broken.push({ key: prefix, whole: true, data: value, why, lost: value !== null, gone: true })
    } else if (Array.isArray(value)) checkList(field, value, out, broken)
    else checkMap(field, value as Obj, prefix, out, broken)
  }
  const isSame = Object.keys(doc).every(field => out[field] === (doc as Obj)[field])
  return broken.length || !isSame ? { state: out as S, broken } : { state: doc, broken }
}

function schemaOf(r: Pick<TimedRecord, 'kind' | 'id'>): Schema | undefined {
  const { field, key } = placeOf(r)
  const d = declared(field)
  if (key === null) return settingSchema(field)
  if (isList(d)) return LISTS[field] ?? listed
  return isMapped(d) ? (MAP_VALUES[field] ?? stamped) : undefined
}

/** Records the server sent, each mended, or marked `unread` when there is no reading it. */
export function checkRecords(records: TimedRecord[]): { records: TimedRecord[]; broken: Broken[] } {
  const broken: Broken[] = []
  const out = records.map(r => {
    const schema = r.deleted ? undefined : schemaOf(r)
    const m = schema && mend(schema, r.data)
    if (!m?.changed) return r
    broken.push({ key: r.kind + ':' + r.id, data: r.data, why: m.why, lost: m.lost, gone: m.gone })
    return m.gone ? { ...r, unread: true } : { ...r, data: m.value }
  })
  return broken.length ? { records: out, broken } : { records, broken }
}

// ------------------------------------------------------------------- the types --

/* What the app itself writes always fits: each type of types/model.ts has to be something its
   schema takes, or this does not compile. */
type Plain<V> = V extends object ? { [K in keyof V]: Plain<V[K]> } : V // an interface has no index signature of its own
type Takes<T extends Schema, V> = Plain<V> extends z.input<T> ? true : never
export const _fits: [
  Takes<typeof row, SetRow>,
  Takes<typeof cfg, ExCfg>,
  Takes<typeof workout, Workout>,
  Takes<typeof routine, Routine>,
  Takes<typeof exercise, Exercise>,
  Takes<typeof weighIn, StoredReading & { d: string }>,
  Takes<typeof measurement, MeasurementEntry>,
  Takes<typeof equipProfile, EquipProfile>,
  Takes<typeof queue, Queue>,
  Takes<typeof rotation, Rotation>,
  Takes<typeof customMeasurements, CustomMeasurement[]>
] = [true, true, true, true, true, true, true, true, true, true, true]

/* And so does each value of every map that core/synced.ts declares: one that is no object needs a line in MAP_SCHEMAS, or the
   app would throw it away at its next start. A map named here is one without it. */
type Maps = { [K in keyof typeof PROFILE]: 'map' extends keyof (typeof PROFILE)[K] ? K : never }[keyof typeof PROFILE]
type ValueOf<K> = K extends keyof State ? NonNullable<NonNullable<State[K]>[keyof NonNullable<State[K]>]> : never
type Fits<K> = K extends keyof typeof MAP_SCHEMAS
  ? Takes<(typeof MAP_SCHEMAS)[K], ValueOf<K>>
  : [ValueOf<K>] extends [object] // TypeScript takes a number for `stamped`, whose fields may all be missing
    ? Takes<typeof stamped, ValueOf<K>>
    : false
type Unfit = { [K in Maps]: Fits<K> extends true ? never : K }[Maps]
export const _mapsFit: [Unfit] extends [never] ? true : Unfit = true
