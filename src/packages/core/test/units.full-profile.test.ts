// The kg ↔ lb switch over a profile that has everything (#501): every number in it is either
// converted or named below as something that is no weight in the profile's unit. The fixtures must
// hold every field that the model's State, Workout, Entry, ExCfg and SetRow name and that can hold a
// number, so a new one does not compile here until it is in them, and fails here until it is
// converted or listed. A field the model does not name, or one deeper down, has to be added by hand.
import { describe, expect, it } from 'vitest'
import { convertExact, convertStateUnit, inUnitOf } from '../units.ts'
import { workoutVolume } from '../history.ts'
import { SYNCED, isMany } from '../synced.ts'
import type { Entry, ExCfg, SetRow, State, Workout } from '../model.ts'

/** The fields a type names, all of them there, but for the ones that hold only words or a yes or no. */
type Every<T> = {
  [K in keyof T as string extends K
    ? never
    : NonNullable<T[K]> extends string | boolean | readonly string[]
      ? never
      : K]-?: NonNullable<T[K]>
}

// 0025 is the bench press; 0314 and 0047 stand in for it, and 0047 is shown in lb.
const PINNED = '0047'
/** What a weight typed in lb for the pinned exercise is stored as in this kg profile (ex-unit.ts). */
const lbs = (n: number): number => convertExact(n, 'lb', 'kg')
const side = (w: number): SetRow => ({ w, r: 8, done: true })

const row = {
  w: 80,
  r: 5,
  sec: 30,
  m: 20,
  at: 1000,
  drops: [{ w: 60, r: 6 }],
  clusters: [{ r: 3, restSec: 15 }],
  rir: 2,
  rpe: 8,
  rpeFrom: 82.5,
  min: 10,
  speed: 9,
  km: 2,
  incline: 1,
  level: 4,
  wp: 50,
  restSec: 120,
  tempo: '3-1-1-0'
} satisfies Omit<Every<SetRow>, 'sides'>

const plan = {
  mode: 'reps',
  sets: 3,
  reps: 8,
  repsMin: 6,
  repsMax: 10,
  setsMax: 5,
  sec: 45,
  m: 40,
  weight: 70,
  min: 20,
  speed: 10,
  incline: 2,
  level: 5,
  warmupSets: 2,
  warmupRows: [
    { w: 40, r: 10 },
    { wp: 50, r: 5 }
  ],
  bands: ['b-red'],
  intensifier: { type: 'dropset', count: 2, pct: 20 },
  pyramid: [12, 10, 8],
  pyramidDraft: [12, 10],
  pyramidWeight: [60, 62.5, 65],
  pyramidRest: [60, 90, 120],
  sgCircuit: { mode: 'emom', every: 60, count: 10 },
  tempo: '3-1-1-0',
  inc: 2.5,
  deloadFactor: 0.9,
  restSec: 150,
  restMin: 60,
  rowReps: [8, 7, 6],
  dup: 1,
  backoffStep: 5,
  backoffSets: { sets: 2, pct: 10, reps: 12 },
  rpeTarget: 8,
  nextRestSec: 100,
  warmupRestSec: 45,
  sideRestSec: 10,
  countInSec: 5
} satisfies Omit<Every<ExCfg>, 'subCfg'> & ExCfg

const slot = {
  ...plan,
  subs: ['0314', PINNED],
  subCfg: {
    '0314': { ...plan, weight: 30, inc: 2 },
    [PINNED]: {
      ...plan,
      weight: lbs(110),
      warmupRows: [{ w: lbs(45), r: 10 }],
      pyramidWeight: [lbs(90), lbs(100), lbs(110)]
    }
  }
} satisfies Every<ExCfg> & ExCfg

const entry = {
  id: '0025',
  sets: [row, { done: true, sides: { L: side(20), R: side(22.5) }, w: 22.5, r: 16 }],
  target: slot,
  planned: { sets: 3, reps: 8, weight: 72.5 },
  sgCircuit: { mode: 'emom', every: 60, count: 10 },
  cut: 1,
  ahead: 1,
  place: { id: '0025', nth: 1, of: 2 },
  optional: { at: 0, sets: [{ w: 100, r: 5, done: false }], lighter: [{ w: 77.5, from: 80 }] },
  topW: 80,
  sessionTarget: { id: 'target', by: 'Coach' },
  // Why progression chose the weight (session-start.ts): a sentence that says its own unit.
  plan: { policy: 'linear', kind: 'deload', weight: 72.5, why: ['Reset to {0} {1}.', 72.5, 'kg'] }
} satisfies Every<Entry> & Entry

const entries: Entry[] = [
  entry,
  { id: PINNED, sets: [{ w: lbs(100), r: 5, done: true }], target: { weight: lbs(100) } }
]
const workout = {
  id: 'w',
  d: '2026-12-01',
  start: 1000,
  end: 2000,
  bw: 80,
  entries,
  vol: workoutVolume({ entries }),
  media: [{ m: 'photo', w: 640, h: 480 }],
  editBase: { note: '', name: 'Push', bw: 80 },
  cur: 1,
  backfill: { durationMin: 60 },
  pausedAt: 1500,
  pausedMs: 60_000,
  short: 30,
  gym: { id: 'home', name: 'Home' }
} satisfies Every<Workout> & Workout
// The running session has no volume yet, and only it has an editor's copy.
const { vol: _vol, ...active } = workout
const { editBase: _editBase, ...logged } = workout

const inventory = {
  plates: { kg: { 20: 4, _ts: 1 }, lb: { 45: 4, _ts: 1 } },
  dumbbells: { kg: { weights: [10, 12.5], _ts: 1 }, lb: { weights: [25, 30], _ts: 1 } },
  barDefaults: { kg: { barbell: 17.5 }, lb: { barbell: 45 } },
  stackWeights: { '0025': { unit: 'kg' as const, weights: [5, 10], _ts: 1 } }
}

const profile = {
  unit: 'kg',
  ...inventory,
  weekStart: 1,
  workouts: [logged],
  routines: [{ id: 'r', name: 'Push', ex: [{ id: '0025', ...slot }] }],
  week: { 1: ['r'] },
  weekApart: { 1: true },
  dayPlan: { '2026-12-02': 'r' },
  planSince: { '2026-12-02:r': 1 },
  dailyFormOn: { '2026-12-02': true },
  nightHours: { '2026-12-02': 7.1 },
  active,
  wc: { rpe: true },
  customEx: [{ id: 'own', n: 'Own', media: { m: 'photo', w: 640, h: 480 } }],
  exHidden: { '0001': { hidden: true, _ts: 1 } },
  exHideRules: { yoga: { hidden: true, _ts: 1 } },
  exWeights: { '0025': { w: 80, d: '2026-12-01' }, [PINNED]: { w: lbs(100) } },
  equipProfiles: [{ id: 'home', accV: 2, ...inventory, _ts: 1 }],
  exAliases: { '0025': ['Bench'] },
  exShownName: { '0025': 'Bench' },
  layout: { home: ['week'] },
  statsLinksOff: ['records'],
  restSound: 'bell',
  holdSound: 'bell',
  classicChime: false,
  restSoundByKind: { warmup: 'bell' },
  reminderSounds: { workout: 'bell' },
  dbLoad: { '0314': { mode: 'each', _ts: 1 } },
  plateUse: { bar: { unit: 'kg', sizes: [20, 10], _ts: 1 } },
  bands: [{ id: 'b-red', name: 'Red', color: '#eb5757', kg: 10 }],
  ladders: [{ id: 'push', steps: ['0025'] }],
  rotation: { id: 'rot', sequence: ['r'], label: '', at: 0 },
  queue: { ids: ['r'], since: 1000 },
  programmes: { p: { id: 'p', weeks: [{ rpe: 8, t: { '0025': { pct: 80, rpe: 8 } } }], _ts: 1 } },
  programme: { id: 'p', startedOn: '2026-12-01', cycle: 1, bump: 2 },
  shortMin: 30,
  restSec: 90,
  compoundRestSec: 180,
  liftKind: { '0025': { kind: 'main', _ts: 1 } },
  exNotes: { '0025': 'Seat 4' },
  bandEx: ['0025'],
  bodyweight: [
    {
      d: '2026-12-01',
      w: 80.4,
      t: 1000,
      ins: [{ id: 'a', d: '2026-12-01', w: 80.4, t: 1000, seen: { t: 1000, kg: 80.35 }, body: { fat: 21, water: 45 } }]
    }
  ],
  weighInsGone: { b: { t: 1000, kg: 80, _ts: 1000 } },
  barWeights: { '0025': 15 },
  avatar: { m: { m: 'photo', w: 640, h: 480 } },
  birthYear: 1990,
  heightCm: 180,
  heartZones: { limits: [110, 130, 160], highest: 184 },
  bodyComp: { fat: { k: 'lean', t: 1000, v: 60 } },
  targetW: 78,
  rateGoal: { dir: 'lose', by: 'w', lo: 0.25, hi: 0.5 },
  reminder: { on: true, time: '08:00' },
  foodReminders: { meals: { lunch: { on: true, time: '12:00' } } },
  measurements: [{ d: '2026-12-01', t: 1000, waist: 80, other: [{ id: 'grip', name: 'Grip', value: 40, unit: 'kg' }] }],
  customMeasurements: [{ id: 'grip', name: 'Grip', unit: 'kg' }],
  measureRounds: { '2026-12-01': { picked: ['waist'], spots: { waist: { tries: [79.8, 80.2] } }, _ts: 1 } },
  measureSpots: { thighLeft: { note: '15 cm above the kneecap', _ts: 1 } },
  warmupRestSec: 45,
  nextRestSec: 120,
  countInSec: 10,
  prefs: { display: { text: 1.1 } },
  cardioBy: { run: 'distance' },
  hints: { swipeSets: true },
  restPauseSec: 15,
  _ts: 1000,
  unitSet: { at: 1000, convert: true },
  resetAt: 1000,
  resetIds: { workouts: ['old'] },
  balanceOverrides: { 'a:b': { id: '0025', _ts: 1 } },
  // Kept beside what the model names.
  exUnit: { [PINNED]: { unit: 'lb', _ts: 1 } },
  wstep: { kg: 2.5, lb: 5 },
  warmupRamp: [{ wp: 50, r: 5 }],
  newExDefaults: { sets: 3, reps: 10, sec: 45 },
  sessionTargets: {
    target: {
      rid: 'r',
      d: '2026-12-02',
      unit: 'kg',
      ex: [{ id: '0025', slot: 0, rows: [{ w: 80, r: 5, rest: 90 }] }],
      _ts: 1
    }
  },
  dayForm: { '2026-12-01': { sleep: 5, fresh: 1, sleepHours: 7.4, where: ['quads'], freshAt: 1, _ts: 1 } }
} satisfies Every<State> & State

// Whole fields that say their own unit, are kept once per unit, or are always kilograms.
const OWN_UNIT = [
  'plates',
  'dumbbells',
  'barDefaults',
  'stackWeights',
  'plateUse',
  'wstep',
  'sessionTargets',
  'bands',
  'bodyComp',
  // What a scale measured, and what was deleted.
  'seen',
  'body',
  'weighInsGone',
  'measurements',
  'measureRounds',
  // From when a workout can count for a planned day.
  'planSince',
  // Hours slept.
  'nightHours',
  // An entry's `plan` is the reason for today's weight, with the unit in the sentence.
  'plan'
]
// Numbers that are no weight, by the name they are kept under (for a list, the list's).
const NO_WEIGHT = new Set(
  `r reps repsMin repsMax sets setsMax rowReps pyramid pyramidDraft count pct cut rounds dup rir rpe rpeTarget wp
   sec restSec restMin rest min every durationMin short shortMin pyramidRest nextRestSec warmupRestSec
   sideRestSec countInSec compoundRestSec restPauseSec m km speed incline level warmupSets deloadFactor cur at start end t _ts
   limits highest ahead nth of pausedAt pausedMs resetAt since cycle bump weekStart accV birthYear heightCm text
   sleep energy fresh calm sleepHours freshAt`.split(/\s+/)
)
// A photo's size in pixels is a `w` too.
const PHOTO = /\b(media|avatar)\b/

/** Every number in `v` with the way to it, 'routines.0.ex.0.weight'. */
function numbers(v: unknown, path = ''): Map<string, number> {
  if (typeof v === 'number') return new Map([[path, v]])
  if (!v || typeof v !== 'object') return new Map()
  return new Map(Object.entries(v).flatMap(([k, x]) => [...numbers(x, path ? `${path}.${k}` : k)]))
}
const isWeight = (path: string): boolean => {
  const keys = path.split('.')
  const name = keys.filter(k => !/^\d+$/.test(k)).at(-1) ?? ''
  return !keys.some(k => OWN_UNIT.includes(k)) && !PHOTO.test(path) && !NO_WEIGHT.has(name)
}

describe('the unit switch over a full profile', () => {
  const before = numbers(profile)
  const lb = convertStateUnit(profile, 'lb')
  const after = numbers(lb)

  it('converts every weight', () => {
    const missed = [...before].filter(([path, v]) => isWeight(path) && !((after.get(path) ?? 0) / v > 1.9))
    expect(missed.map(([path]) => path)).toEqual([])
  })

  // A list or map that is declared without a line here would be switched without anyone having looked.
  it('has everything that is declared, or says here that there is no weight in it', () => {
    const none =
      `dayNotes gymCards balanceOverrides loadKind exMerged exGym exMedia recoverySessions activities gymNotes
      journalFolders dayPhotos`.split(/\s+/)
    const many = Object.keys(SYNCED).filter(field => isMany(SYNCED[field]))
    expect(many.filter(field => !(field in profile) && !none.includes(field))).toEqual([])
  })

  it('leaves everything that is no weight as it was', () => {
    const moved = [...before].filter(([path, v]) => !isWeight(path) && after.get(path) !== v)
    expect(moved.map(([path]) => path)).toEqual([])
    expect([...after.keys()]).toEqual([...before.keys()])
  })

  it('gives every number back when it is switched back', () => {
    expect(convertStateUnit(lb, 'kg')).toEqual(profile)
  })

  it('"Keep the numbers, change the label" changes no number', () => {
    const kept = inUnitOf(profile, { unit: 'lb', unitSet: { at: 2000, convert: false } })
    expect(kept).toEqual({ ...profile, unit: 'lb' })
  })
})
