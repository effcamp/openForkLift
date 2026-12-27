/* What is synced: every list, map and setting of the profile, declared once, for the app, the server and the MCP server
   (root docs/design/SYNC.md, "Adding something"). Splitting the profile into records and joining it again, the empty profile
   and the defaults, the basic checks, the order of a list, what a backup or a sign-in brings along and what an API token
   may read all follow from it.

   A new one takes two places: its line here and its type in model.ts. A map whose values are no objects takes a third, their
   shape in the app's lib/saved-data.ts (MAP_SCHEMAS), which doesn't compile without it.

     injuries:  { list: true, token: 'workouts' },   items { id, ... }, in the order the app keeps them
     exMoods:   { map: true, token: 'none' },        values by key, each with `_ts` when it is an object
     restSound: { setting: 'bell' },                 one value, 'bell' until somebody chooses another

   With a weight in the profile's unit it needs a line in units.ts too, which its test asks for. After an update that
   declares something new the app reads everything from the server once: the version before may have passed over it.

   Types are all this file imports, and nothing keeps a copy of it: a test declares a list by adding it. */
import type { State, WeightUnit } from './model.ts'

/** What of an API token's permissions lets it read this (services/api/tokens.ts). 'any': every token that reads anything.
    'none': no token. */
export type TokenPart = 'workouts' | 'plans' | 'bodyweight' | 'measurements' | 'notes' | 'any' | 'none'

interface Kept {
  /** Nothing a person wrote down, so another version of it is no loss and is not asked about: 'app', what the app works out by
      itself; 'setup', how an exercise or a gym is set up. */
  kept?: 'app' | 'setup'
}
export interface ListOf extends Kept {
  /** Each item is a record. true: kept with the maps' entries. A name: the kind with a table of its own (packages/db). */
  list: string | true
  /** It has no order of its own: its items go by their day and time. 'readings': an item is a day, and each of its readings
      is the record (weigh-ins.ts). */
  days?: 'items' | 'readings'
  token: TokenPart | readonly TokenPart[]
}
export interface MapOf extends Kept {
  /** Each key is a record. true, or a name, as for a list. */
  map: string | true
  token: TokenPart | readonly TokenPart[]
}
export interface SettingOf {
  /** The default, which counts as not chosen: it is not sent, and the server fills it in. Undefined: there is none. */
  setting: unknown
  /** Left out: 'any'. */
  token?: TokenPart | readonly TokenPart[]
  /** How it goes along when a copy is added to this one, which otherwise leaves the settings alone (the app's
      store/profile/adding.ts): 'plan', day by day; 'schedule', where nothing is planned here; 'favourites', those of both;
      'missing', where there is none here. */
  join?: 'plan' | 'schedule' | 'favourites' | 'missing'
}
/** Never leaves the device. */
export interface LocalOf {
  local: unknown
}
export type Declared = ListOf | MapOf | SettingOf | LocalOf

export const PROFILE = {
  unit: { setting: 'kg' } as { setting: WeightUnit },
  // Accessories. Main lifts follow rest-defaults.ts compoundRest until `compoundRestSec` is set.
  restSec: { setting: 90 },
  restPauseSec: { setting: 15 },
  sound: { setting: true },
  soundOnSilent: { setting: false },
  vibrateOnSilent: { setting: false },
  timerFlash: { setting: false },
  timedSetOvertime: { setting: false },
  // The countdown before a timed set, in seconds, 0 for none (the app's lib/auto-holds.ts countInSecFor).
  countInSec: { setting: 3 },
  keepAwake: { setting: true },
  theme: { setting: 'dark' },
  body: { setting: 'male' },
  targetW: { setting: null, token: 'bodyweight' },
  // The weekly-rate corridor on the body-weight card (#759, weight-rate.ts rateCorridor).
  rateGoal: { setting: null, token: 'bodyweight' },
  // One entry a day with its readings, and a record for each reading (weigh-ins.ts).
  bodyweight: { list: 'weigh_in', days: 'readings', token: 'bodyweight' },
  routines: { list: 'routine', token: 'plans' },
  week: { setting: {}, token: 'plans', join: 'plan' },
  dayPlan: { setting: {}, token: 'plans', join: 'plan' },
  // Beside a day of `dayPlan` that names a routine of the loop: { '<iso>:<routine id>': ms }, from when a workout counts
  // for it (day-plans.ts).
  planSince: { map: true, token: 'plans', kept: 'app' },
  // A note per day off (#261): { [iso]: { tag, text, _ts } } (day-notes.ts). A noted day is
  // excused from the missed-day nudge; each day is a record of its own.
  dayNotes: { map: 'day_note', token: 'notes' },
  // The daily check-in (v1.4.5): { [iso]: { sleep, energy, fresh, calm, where, lighter, _ts } }
  // (the app's lib/daily-form.ts), merged per day like dayNotes. `dailyForm` is its switch: undefined until
  // asked once, then true or false. `dailyFormDay` is the day it was put away. `dailyFormOn` is from which day it was on or
  // off, { [iso]: boolean }: a day without an answer counts as fine only while it was on (#631). `nightHours` are the hours slept,
  // { [iso]: 7.1 }, of days that were answered before the watch sent them.
  dayForm: { map: 'day_form', token: 'none' },
  dailyFormDay: { setting: null },
  dailyFormOn: { map: true, token: 'none', kept: 'app' },
  nightHours: { map: true, token: 'none', kept: 'app' },
  // Body measurements (#82, #699): one check-in per day; canonical cm, kg or % according to
  // the field's unit (measurements.ts); each with an id of its own.
  measurements: { list: 'measurement', days: 'items', token: 'measurements' },
  measurementEnabled: { setting: null, token: 'measurements' },
  customMeasurements: { setting: [], token: 'measurements', join: 'missing' },
  // The guided rounds by day (#552, measure-round.ts): the single tries behind a day's values, and what was skipped.
  measureRounds: { map: true, token: 'measurements' },
  // Where the tape was at a spot (#552, measure-place.ts): a picture and a note. For the owner alone: no token reads it.
  measureSpots: { map: true, token: 'none' },
  // Lengths in 'cm' or 'in' (#932), whatever the weight unit; null goes with it (lb → in).
  measureUnit: { setting: null },
  queue: { setting: null, token: 'plans', join: 'schedule' }, // a planner's floating week (queue.ts) — via the API, or by this rotation feature (below)
  // The in-app rotation's reusable definition — { id, sequence, label } (rotation.ts). Never
  // a live queue: it only ever feeds `queue`, and `queue.rotationId` says the pass is managed here.
  rotation: { setting: null, token: 'plans', join: 'schedule' },
  // null | 'week' | 'rotation' — which of the two scheduling screens Home/Plan show. A live
  // queue always wins regardless of this (scheduleModeOf, rotation.ts): the flag exists only
  // to keep Rotation selected, and the weekday grid hidden, from the moment it's chosen in
  // Settings/Plan through to the first routine being added — there's no queue yet to derive it from.
  scheduleMode: { setting: null, token: 'plans', join: 'schedule' },
  // Programmes (#159, programmes.ts): { [id]: programme }, merged per programme, and the one
  // running ({ id, startedOn, pausedOn?, cycle, bump, saved }) or null. Starting one writes its
  // schedule into `week` or `rotation` above, so everything that reads those follows it.
  programmes: { map: 'programme', token: 'plans' },
  programme: { setting: null, token: 'plans', join: 'schedule' },
  exWeights: { map: true, token: 'workouts', kept: 'app' },
  workouts: { list: 'workout', token: 'workouts' },
  active: { local: null },
  customEx: { list: 'exercise', token: ['workouts', 'plans'] },
  // Stats activity heatmap metric. Profiles without this key continue to open on time.
  heatmapMetric: { setting: 'time' },
  // Settings → Units → "Count warm-ups in volume" (#719): off keeps volume to work sets.
  volumeWarmups: { setting: false },
  // Settings → Units → "Count body weight in bodyweight lifts" (#794): off keeps a pull-up at its belt.
  volumeBodyweight: { setting: false },
  // How the Library, the exercise picker and the muscle explorer show exercises — 'list' (rows
  // with a small thumbnail) or 'cards' (a grid of pictures with the name underneath). Switched
  // by the button in those headers (ExerciseViewToggle); older profiles overlay onto the list.
  exerciseView: { setting: 'list' },
  // Which controls the workout screen shows besides the sets themselves. The default is the
  // lean layout: one "more" button per exercise and a menu on each set number. Every switch
  // brings one of the old always-visible button groups back (Settings → During a workout).
  wc: {
    setting: {
      steppers: true, // +/- buttons on every weight/reps/effort field
      setShortcuts: false, // "+ Drop" / "+ Burst" chips on every set and the warm-up/remove/add row
      pairButtons: false, // read by nothing since #568; without it a saved copy would no longer be the default, and be sent
      exerciseButtons: false, // Move up/down, Swap, Remove exercise below the exercise
      exerciseChips: true, // the numbered chip per exercise at the top of the workout (#323); one row
      // of fixed height that replaces the "Exercise 2 / 5" line in Cards and Focus
      muscleMap: true, // the tiny body in the workout header that fills in as sets are ticked (#670);
      // no taller than the header's buttons, so it costs no height
      swipeSets: true // swipe actions: a set row (start deletes with Undo, end copies) and, despite the
      // name, Plan's routines and routine exercises too (Settings: "Swipe actions")
    }
  },
  // One-time hints already shown to this profile, synced so each shows once per person rather
  // than once per device: { swipeSets: true } after the first swipe-on-sets nudge (Workout.jsx).
  hints: { setting: {} },
  // effort: which per-set effort scale is logged — 'none' | 'rir' | 'rpe'. null, not 'none', so
  // that a profile which never chose (loaded state is overlaid on these defaults, on every path: local,
  // server pull, backup import) still falls back to the `showRir` boolean this replaced and
  // keeps the column it had. See effortOf.
  // nudge/tone: the missed-workout nudge (nudge.ts), opt-in, rides on the reminder.
  reminder: { setting: { on: false, time: '08:00', tz: null, nudge: false, tone: 'friendly' } },
  effort: { setting: null },
  autoBackup: { setting: false },
  // Equipment profiles (issue: filter Library/picker/routines by what you actually own —
  // e.g. "Home" vs "Gym" — building on the session-only equipment filter from issue #6).
  // Since 1.4.4 (#808) each profile is a gym and also keeps that gym's plates, dumbbells, bars and
  // machine stacks; the top-level plates/dumbbells/barDefaults/stackWeights below are the active
  // gym's copy, and `invGym` (absent until there is a profile) names the gym that copy belongs to.
  // How the two are kept in step, and why: lib/gym-inventory.ts.
  equipProfiles: { list: 'equipment_profile', token: 'any' },
  activeEquipId: { setting: null },
  equipFilterOn: { setting: false },
  // Standing per-exercise notes, keyed by exercise id: the gym-specific facts that are true
  // every time you do the movement ("seat 4, pin 7"). Distinct from a routine's `note`, which
  // belongs to one exercise in one plan, and from a session note, which belongs to one day.
  exNotes: { map: true, token: 'notes' },
  exAliases: { map: true, token: 'any' },
  exShownName: { map: true, token: 'any' },
  // Favourite exercise ids (issue #6) — sorted to the top of the picker/Library. Personal, so
  // it syncs with the profile but is never part of a shared plan bundle (lib/favourites.ts).
  favEx: { setting: [], join: 'favourites' },
  // First day of the week as a getDay() index — 1 Monday, 0 Sunday. Monday is the default so
  // every profile written before this setting existed keeps the week it has been looking at.
  // See format.ts: nothing reads this field directly, everything goes through the helpers.
  weekStart: { setting: 1 },
  // Decimals on displayed weights: 1 by default, 2 for anyone loading quarter plates or
  // microplates (issue #139). Display only — nothing is stored or rounded differently.
  wdec: { setting: 1 },
  // Cardio speed shown in 'kmh' or 'mph'. null follows the weight unit (lb reads mph). Display
  // only as well: every speed is stored in km/h (speed.ts).
  speedUnit: { setting: null },
  // Per-exercise bar weight overrides, keyed by exercise id, in the profile unit (see
  // bar.ts). Personal equipment, so it syncs with the account but never travels in a
  // shared plan. Logged weights stay the total — this only feeds the plate math.
  barWeights: { map: true, token: 'plans', kept: 'setup' },
  // Your bars, per unit: { kg: { 'olympic barbell': 15, … }, lb: { … } } (bar.ts
  // ownBarDefault). What every exercise of that bar type without its own barWeights entry
  // starts from. Not declared on purpose: absent means the built-in bars, and a plain setting
  // like restSec for the sync.
  // Plate inventory, per unit: { lb: { 45: 1, 35: 1, …, _ts }, kg: { … } } — pairs of each size
  // you own (plates.ts), with when the list was last changed. Kept per unit: a 45 lb plate is not a 20.4 kg one, so a unit
  // switch shows the other unit's inventory instead of converting this one. Absent for a unit,
  // or a list with no sizes = the standard set, plenty of each. Display only, like barWeights.
  plates: { map: true, token: 'any', kept: 'setup' },
  // How an exercise is plate-loaded when the equipment does not say, keyed by exercise id:
  // { kind: 'pairs' | 'single' | 'none' | null, _ts } (plates.ts loadKindFor). A plate-loaded
  // leg press is 'single'; a barbell you never load plates on is 'none'. Absent or null = derived
  // from the equipment. Stamped like the plate list, for the same reason.
  loadKind: { map: true, token: 'plans', kept: 'setup' },
  // The plate sizes an exercise is loaded with, keyed by exercise id, or 'bar' for every bar lift
  // without its own: { unit, sizes: [45, 25, 10, 5], _ts } (plates.ts plateUseFor). Absent or
  // without sizes = every size you own.
  plateUse: { map: true, token: 'plans', kept: 'setup' },
  // What a dumbbell or kettlebell weight means, keyed by exercise id: { mode: 'each' | 'total' |
  // null, _ts } (dumbbells.ts). Absent or null = as entered, counted once, which is how every
  // set was read before the choice existed. A routine slot can say its own (cfg.dbLoad).
  dbLoad: { map: true, token: 'any', kept: 'setup' },
  // The dumbbells you own, per unit: { kg: { weights: [3, 6, 8, …], _ts }, lb: { … } }
  // (dumbbells.ts). Single bells, lightest first. Kept per unit and stamped like the plates;
  // absent or empty = no list, and dumbbell lifts step by their increment as before.
  dumbbells: { map: true, token: 'any', kept: 'setup' },
  // A machine's own weight stack, keyed by exercise id: { unit, weights: [5, 11.3, 18.1, …], _ts }
  // (dumbbells.ts, issue #688). Absent or empty = the increment decides, as before.
  stackWeights: { map: true, token: 'any', kept: 'setup' },
  // An exercise's own weight unit, keyed by exercise id: { unit: 'kg' | 'lb' | null, _ts }
  // (ex-unit.ts, issue #657). Shown and typed in that unit, still stored in the profile's.
  // Absent or null = the profile's unit. Stamped like dbLoad.
  exUnit: { map: true, token: 'any', kept: 'setup' },
  // Main lift or accessory, keyed by exercise id: { kind: 'main' | 'accessory' | null, _ts }
  // (lift-kind.ts). Absent or null = its name decides. Stamped like dbLoad.
  liftKind: { map: true, token: 'plans', kept: 'setup' },
  // Gym check-in cards (see views/CheckIn.tsx). Each is a membership
  // code shown as a QR/barcode at the gym's turnstile — added by typing it, importing a photo
  // of the card, or scanning it. We only ever keep the code's VALUE, never a photo: the image
  // is regenerated from `value` every time it's shown (lib/qr.ts). `fmt` is the barcode symbology
  // ('qrcode' | 'ean13' | 'code128' | … — lower-cased BarcodeFormat) so it renders as the same
  // kind of code the gym issued. Just data, so it syncs and backs up like everything else.
  //   [{ id, label, value, fmt }]
  gymCards: { list: 'gym_card', token: 'none' },
  // The card the check-in screen last settled on, so it reopens where you left it (handy when
  // you have more than one gym). Holds a gymCards id, or null before any card exists / is chosen;
  // a stale id (card since removed) is simply ignored by the view.
  lastGymCardId: { setting: null, token: 'none' },
  // Whether the check-in feature is on at all (Settings toggle). Off hides the Home
  // card and the /checkin route; the saved gymCards stay so turning it back on restores them.
  // Defaults on; an older profile without the key reads as on (`!== false`).
  checkIn: { setting: true },
  // Whether the body-weight summary card is shown on Home. Off only hides that card: existing
  // entries, Stats and imports keep working.
  // Defaults on; an older profile without the key reads as on (`!== false`).
  showWeightCard: { setting: true },
  // Whether water tracking shows: the water card on Food and the water line on Home's food card.
  // Off only hides them: drinks already logged and the water goal stay. Defaults on; an older
  // profile without the key reads as on (`!== false`).
  showWater: { setting: true },
  // "What fits now" at the end of today's diary. Its × and Settings → Food switch it off. Defaults
  // on; an older profile without the key reads as on (`!== false`).
  showFits: { setting: true },
  // On the diary every meal starts as one line (components/FoodMealCard.tsx); off, they start open
  // (Settings → Food). Defaults on; an older profile without the key reads as on (`!== false`).
  foldMeals: { setting: true },
  // The connection banner at the top (components/SyncBanner.tsx, #369/#330). Off hides it; a
  // stuck sync then shows as a dot on Home instead. Defaults on; an older profile without the
  // key reads as on (`!== false`).
  connStatus: { setting: true },
  // The quiet line a device with no server shows ("On this phone only…", "Guest mode…", #454).
  // That is a choice, not a fault, so its × hides it for good; a real problem still shows the bar.
  // Defaults on; an older profile without the key reads as on (`!== false`).
  connLocal: { setting: true },
  // Where a planned session's reps come from (Settings → During a workout, session-start.ts):
  // 'plan' opens at the routine's own sets × reps and lets history and progression decide the
  // weight; 'last' carries the reps over from the last session, the way it always worked before,
  // and the weight too for an exercise with progression off (nothing else decides it).
  // Absent reads as 'plan' too, which is what the MCP bridge sees on a raw state file.
  startFrom: { setting: 'plan' },
  // Warm-ups that build themselves from the work weight (Settings → Workout, warmup-ramp.ts):
  // 'off', 'compounds' or 'all'. Absent reads as off, the way every plan worked before.
  warmupAuto: { setting: 'off' },
  // Where "last time" is read from (Settings → During a workout, history.ts lastAcrossRoutines,
  // #770): 'routine' is the routine's own last session of the exercise, as it has been since #216;
  // 'any' is its newest session in any workout. Absent reads as 'routine'.
  lastFrom: { setting: 'routine' },
  // The rule of a reps exercise whose routine sets none (Settings → Fine-tuning, progression.ts
  // profileRule). Absent reads as 'linear' too, the way the app always behaved.
  progDefault: { setting: 'linear' },
  // What the line under an exercise holds today's rows against (#173, views/workout/past.ts): 'last'
  // is the last time in that routine, 'best' the best set of the exercise ever logged. Tapping
  // the line switches it. Absent reads as 'last', the line as it always was.
  logRef: { setting: 'last' },
  // Structural Balance (views/StructuralBalance.tsx): which built-in ratio template is active,
  // and per-role exercise overrides keyed by `${templateId}:${roleId}` — see
  // lib/structuralBalance.ts's overrideKey(). An override (`{ id, _ts }`, `id: null` once
  // cleared) replaces that role's curated exercise-id whitelist with a single user-chosen
  // exercise id; `_ts` says when it was chosen.
  balanceTemplate: { setting: 'poliquin' as const },
  balanceOverrides: { map: true, token: 'any', kept: 'setup' },
  // Per exercise: the one it was merged into, whether it is hidden, the gym it is for, its picture.
  exMerged: { map: true, token: 'any', kept: 'setup' },
  exHidden: { map: true, token: 'any', kept: 'setup' },
  exHideRules: { map: true, token: 'any', kept: 'setup' },
  exGym: { map: true, token: 'any', kept: 'setup' },
  exMedia: { map: true, token: 'none', kept: 'setup' },
  // What the next session of a routine is to do.
  sessionTargets: { map: true, token: 'plans', kept: 'app' },
  recoverySessions: { map: true, token: 'workouts' },
  activities: { map: true, token: 'workouts' },
  gymNotes: { map: true, token: 'notes' },
  journalFolders: { map: true, token: 'notes' },
  dayPhotos: { map: true, token: 'none' },
  // What the health hub says of the body and belongs to no weigh-in here. A weigh-in has its own (weigh-ins.ts `body`).
  bodyComp: { map: true, token: 'measurements' },
  // The weigh-ins somebody deleted, by id, so that no copy of one comes back from the health hub or an import (weigh-ins.ts).
  weighInsGone: { map: true, token: 'none', kept: 'app' },
  // Facts about the body, for the tools and the strength levels: personal, so no setting that rides along with plans.
  heightCm: { setting: undefined, token: ['bodyweight', 'measurements'] },
  birthYear: { setting: undefined, token: ['bodyweight', 'measurements'] },
  sex: { setting: undefined, token: ['bodyweight', 'measurements'] },
  // Where the heart rate zones begin, or the highest heart rate they are worked out with (heart-zones.ts). What somebody
  // typed, never what was measured: that stays with the health records.
  heartZones: { setting: null, token: 'none' },
  avatar: { setting: undefined, token: 'none' },
  // Recordings of one's own.
  sounds: { setting: undefined, token: 'none' }
} satisfies Record<string, Declared>

/** The same, to look anything up in. What is not declared is a setting without a default. */
export const SYNCED: Record<string, Declared | undefined> = PROFILE

export const isList = (d: Declared | undefined): d is ListOf => !!d && 'list' in d
export const isMapped = (d: Declared | undefined): d is MapOf => !!d && 'map' in d
export const isLocal = (d: Declared | undefined): d is LocalOf => !!d && 'local' in d
/** A field that is records of its own, a list or a map, and not one value. */
export const isMany = (d: Declared | undefined): d is ListOf | MapOf => isList(d) || isMapped(d)

/** How a field of the profile is declared. Own keys only: `constructor` in a document names nothing. */
export const declared = (field: string): Declared | undefined =>
  Object.hasOwn(SYNCED, field) ? SYNCED[field] : undefined

/** A profile with nothing in it: every list and map empty, every setting at its default. */
export function emptyProfile(): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [field, d] of Object.entries(SYNCED)) {
    if (isList(d)) out[field] = []
    else if (isMapped(d)) out[field] = {}
    else if (d) {
      const v = 'local' in d ? d.local : d.setting
      if (v !== undefined) out[field] = JSON.parse(JSON.stringify(v))
    }
  }
  return out
}

/** The parts of a token's permissions that a field is under. */
export function tokenParts(d: Declared | undefined): readonly TokenPart[] {
  if (isLocal(d)) return ['none']
  const part = d?.token ?? 'any'
  return typeof part === 'string' ? [part] : part
}

/** All that is declared, as text: another one than before says that an update came with something new. */
export const declaredNow = (): string =>
  Object.entries(SYNCED)
    .map(([field, d]) => field + (isList(d) ? '[]' : isMapped(d) ? '{}' : ''))
    .sort()
    .join(' ')

type Values = { [K in keyof typeof PROFILE]: (typeof PROFILE)[K] extends { setting: infer V } ? V : undefined }
/** The defaults, by field. */
export type Defaults = { [K in keyof Values as Values[K] extends undefined ? never : K]: Values[K] }
// A default has to be something its type in model.ts can hold, or this does not compile.
export const _fits: Defaults extends Partial<State> ? true : never = true
