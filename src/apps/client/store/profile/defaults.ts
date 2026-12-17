import { DEFAULT_TEMPLATE_ID } from '../../lib/structuralBalanceTemplates.ts'
import { WC_DEFAULT } from '../../lib/workout-controls.ts'
import { type State } from '@forklift/core/model'
import { type Doc } from '@forklift/core/sync-merge'

/** A copy read loosely, as storage, a backup or the server hands it over: the store's shape once DEF is under it. */
export function asState(d: Doc | Record<string, unknown>): State {
  return d as State
}

/** The settings every loaded copy starts from: a saved copy goes over it (Object.assign). */
export const DEF = {
  unit: 'kg',
  // Accessories. Main lifts follow core/rest-defaults.ts compoundRest until `compoundRestSec` is set.
  restSec: 90,
  restPauseSec: 15,
  sound: true,
  soundOnSilent: false,
  vibrateOnSilent: false,
  timerFlash: false,
  timedSetOvertime: false,
  keepAwake: true,
  theme: 'dark',
  body: 'male',
  targetW: null,
  // The weekly-rate corridor on the body-weight card (#759, core/bodyweight.ts rateCorridor).
  rateGoal: null,
  bodyweight: [],
  routines: [],
  week: {},
  dayPlan: {},
  // A note per day off (#261): { [iso]: { tag, text, _ts } } (core/day-notes.ts). A noted day is
  // excused from the missed-day nudge; each day merges on its own stamp (core/sync-merge.ts).
  dayNotes: {},
  // The daily-form check-in before a workout (v1.4.5): { [iso]: { sleep, energy, sore, stress, lighter, _ts } }
  // (lib/daily-form.ts), merged per day like dayNotes. `dailyForm` is its switch: undefined until
  // asked once, then true or false.
  dayForm: {},
  // Body measurements (#82, #699): one check-in per day; canonical cm, kg or % according to
  // the field's unit (core/measurements.ts); merged like weigh-ins (core/sync-merge.ts).
  measurements: [],
  measurementEnabled: null,
  customMeasurements: [],
  // Lengths in 'cm' or 'in' (#932), whatever the weight unit; null goes with it (lb → in).
  measureUnit: null,
  queue: null, // a planner's floating week (core/queue.ts) — via the API, or by this rotation feature (below)
  // The in-app rotation's reusable definition — { id, sequence, label } (core/rotation.ts). Never
  // a live queue: it only ever feeds `queue`, and `queue.rotationId` says the pass is managed here.
  rotation: null,
  // null | 'week' | 'rotation' — which of the two scheduling screens Home/Plan show. A live
  // queue always wins regardless of this (scheduleModeOf, core/rotation.ts): the flag exists only
  // to keep Rotation selected, and the weekday grid hidden, from the moment it's chosen in
  // Settings/Plan through to the first routine being added — there's no queue yet to derive it from.
  scheduleMode: null,
  // Programmes (#159, core/programmes.ts): { [id]: programme }, merged per programme, and the one
  // running ({ id, startedOn, pausedOn?, cycle, bump, saved }) or null. Starting one writes its
  // schedule into `week` or `rotation` above, so everything that reads those follows it.
  programmes: {},
  programme: null,
  exWeights: {},
  workouts: [],
  active: null,
  customEx: [],
  // Stats activity heatmap metric. Profiles without this key continue to open on time.
  heatmapMetric: 'time',
  // Settings → Units → "Count warm-ups in volume" (#719): off keeps volume to work sets.
  volumeWarmups: false,
  // Settings → Units → "Count body weight in bodyweight lifts" (#794): off keeps a pull-up at its belt.
  volumeBodyweight: false,
  // How the Library, the exercise picker and the muscle explorer show exercises — 'list' (rows
  // with a small thumbnail) or 'cards' (a grid of pictures with the name underneath). Switched
  // by the button in those headers (ExerciseViewToggle); older profiles overlay onto the list.
  exerciseView: 'list',
  // Which controls the workout screen shows besides the sets themselves. The default is the
  // lean layout: one "more" button per exercise and a menu on each set number. Every switch
  // brings one of the old always-visible button groups back (Settings → During a workout).
  wc: { ...WC_DEFAULT },
  // One-time hints already shown to this profile, synced so each shows once per person rather
  // than once per device: { swipeSets: true } after the first swipe-on-sets nudge (Workout.jsx).
  hints: {},
  // effort: which per-set effort scale is logged — 'none' | 'rir' | 'rpe'. null, not 'none', so
  // that a profile which never chose (loaded state is overlaid on DEF, on every path: local,
  // server pull, backup import) still falls back to the `showRir` boolean this replaced and
  // keeps the column it had. See effortOf.
  // nudge/tone: the missed-workout nudge (core/nudge.ts), opt-in, rides on the reminder.
  reminder: { on: false, time: '08:00', tz: null, nudge: false, tone: 'friendly' },
  effort: null,
  autoBackup: false,
  // Equipment profiles (issue: filter Library/picker/routines by what you actually own —
  // e.g. "Home" vs "Gym" — building on the session-only equipment filter from issue #6).
  // Since 1.4.4 (#808) each profile is a gym and also keeps that gym's plates, dumbbells, bars and
  // machine stacks; the top-level plates/dumbbells/barDefaults/stackWeights below are the active
  // gym's copy, and `invGym` (absent until there is a profile) names the gym that copy belongs to.
  // How the two are kept in step, and why: lib/gym-inventory.ts.
  equipProfiles: [],
  activeEquipId: null,
  equipFilterOn: false,
  // Standing per-exercise notes, keyed by exercise id: the gym-specific facts that are true
  // every time you do the movement ("seat 4, pin 7"). Distinct from a routine's `note`, which
  // belongs to one exercise in one plan, and from a session note, which belongs to one day.
  exNotes: {},
  exAliases: {},
  exShownName: {},
  // Favourite exercise ids (issue #6) — sorted to the top of the picker/Library. Personal, so
  // it syncs with the profile but is never part of a shared plan bundle (lib/favourites.ts).
  favEx: [],
  // First day of the week as a getDay() index — 1 Monday, 0 Sunday. Monday is the default so
  // every profile written before this setting existed keeps the week it has been looking at.
  // See core/format.ts: nothing reads this field directly, everything goes through the helpers.
  weekStart: 1,
  // Decimals on displayed weights: 1 by default, 2 for anyone loading quarter plates or
  // microplates (issue #139). Display only — nothing is stored or rounded differently.
  wdec: 1,
  // Cardio speed shown in 'kmh' or 'mph'. null follows the weight unit (lb reads mph). Display
  // only as well: every speed is stored in km/h (core/speed.ts).
  speedUnit: null,
  // Per-exercise bar weight overrides, keyed by exercise id, in the profile unit (see
  // core/bar.ts). Personal equipment, so it syncs with the account but never travels in a
  // shared plan. Logged weights stay the total — this only feeds the plate math.
  barWeights: {},
  // Your bars, per unit: { kg: { 'olympic barbell': 15, … }, lb: { … } } (core/bar.ts
  // ownBarDefault). What every exercise of that bar type without its own barWeights entry
  // starts from. Not in DEF on purpose: absent means the built-in bars, and a plain setting
  // like restSec for the sync (stamped as a whole in `edited`).
  // Plate inventory, per unit: { lb: { 45: 1, 35: 1, …, _ts }, kg: { … } } — pairs of each size
  // you own (core/plates.ts), stamped with when the list was last changed so a sync keeps the
  // later one (core/sync-merge.ts). Kept per unit: a 45 lb plate is not a 20.4 kg one, so a unit
  // switch shows the other unit's inventory instead of converting this one. Absent for a unit,
  // or a list with no sizes = the standard set, plenty of each. Display only, like barWeights.
  plates: {},
  // How an exercise is plate-loaded when the equipment does not say, keyed by exercise id:
  // { kind: 'pairs' | 'single' | 'none' | null, _ts } (core/plates.ts loadKindFor). A plate-loaded
  // leg press is 'single'; a barbell you never load plates on is 'none'. Absent or null = derived
  // from the equipment. Stamped like the plate list, for the same reason.
  loadKind: {},
  // The plate sizes an exercise is loaded with, keyed by exercise id, or 'bar' for every bar lift
  // without its own: { unit, sizes: [45, 25, 10, 5], _ts } (core/plates.ts plateUseFor). Absent or
  // without sizes = every size you own.
  plateUse: {},
  // What a dumbbell or kettlebell weight means, keyed by exercise id: { mode: 'each' | 'total' |
  // null, _ts } (core/dumbbells.ts). Absent or null = as entered, counted once, which is how every
  // set was read before the choice existed. A routine slot can say its own (cfg.dbLoad).
  dbLoad: {},
  // The dumbbells you own, per unit: { kg: { weights: [3, 6, 8, …], _ts }, lb: { … } }
  // (core/dumbbells.ts). Single bells, lightest first. Kept per unit and stamped like the plates;
  // absent or empty = no list, and dumbbell lifts step by their increment as before.
  dumbbells: {},
  // A machine's own weight stack, keyed by exercise id: { unit, weights: [5, 11.3, 18.1, …], _ts }
  // (core/dumbbells.ts, issue #688). Absent or empty = the increment decides, as before.
  stackWeights: {},
  // An exercise's own weight unit, keyed by exercise id: { unit: 'kg' | 'lb' | null, _ts }
  // (core/ex-unit.ts, issue #657). Shown and typed in that unit, still stored in the profile's.
  // Absent or null = the profile's unit. Stamped like dbLoad.
  exUnit: {},
  // Main lift or accessory, keyed by exercise id: { kind: 'main' | 'accessory' | null, _ts }
  // (core/lift-kind.ts). Absent or null = its name decides. Stamped like dbLoad.
  liftKind: {},
  // Gym check-in cards (see views/CheckIn.tsx). Each is a membership
  // code shown as a QR/barcode at the gym's turnstile — added by typing it, importing a photo
  // of the card, or scanning it. We only ever keep the code's VALUE, never a photo: the image
  // is regenerated from `value` every time it's shown (lib/qr.ts). `fmt` is the barcode symbology
  // ('qrcode' | 'ean13' | 'code128' | … — lower-cased BarcodeFormat) so it renders as the same
  // kind of code the gym issued. Just data, so it syncs and backs up like everything else.
  //   [{ id, label, value, fmt }]
  gymCards: [],
  // The card the check-in screen last settled on, so it reopens where you left it (handy when
  // you have more than one gym). Holds a gymCards id, or null before any card exists / is chosen;
  // a stale id (card since removed) is simply ignored by the view.
  lastGymCardId: null,
  // Whether the check-in feature is on at all (Settings toggle). Off hides the Home
  // card and the /checkin route; the saved gymCards stay so turning it back on restores them.
  // Defaults on; an older profile without the key reads as on (`!== false`).
  checkIn: true,
  // Whether the body-weight summary card is shown on Home. Off only hides that card: existing
  // entries, Stats and imports keep working.
  // Defaults on; an older profile without the key reads as on (`!== false`).
  showWeightCard: true,
  // Whether water tracking shows: the water card on Food and the water line on Home's food card.
  // Off only hides them: drinks already logged and the water goal stay. Defaults on; an older
  // profile without the key reads as on (`!== false`).
  showWater: true,
  // "What fits now" at the end of today's diary. Its × and Settings → Food switch it off. Defaults
  // on; an older profile without the key reads as on (`!== false`).
  showFits: true,
  // On the diary every meal starts as one line (components/FoodMealCard.tsx); off, they start open
  // (Settings → Food). Defaults on; an older profile without the key reads as on (`!== false`).
  foldMeals: true,
  // The connection banner at the top (components/SyncBanner.tsx, #369/#330). Off hides it; a
  // stuck sync then shows as a dot on Home instead. Defaults on; an older profile without the
  // key reads as on (`!== false`).
  connStatus: true,
  // The quiet line a device with no server shows ("On this phone only…", "Guest mode…", #454).
  // That is a choice, not a fault, so its × hides it for good; a real problem still shows the bar.
  // Defaults on; an older profile without the key reads as on (`!== false`).
  connLocal: true,
  // Where a planned session's reps come from (Settings → During a workout, core/session-start.ts):
  // 'plan' opens at the routine's own sets × reps and lets history and progression decide the
  // weight; 'last' carries the reps over from the last session, the way it always worked before,
  // and the weight too for an exercise with progression off (nothing else decides it).
  // Absent reads as 'plan' too, which is what the MCP bridge sees on a raw state file.
  startFrom: 'plan',
  // Warm-ups that build themselves from the work weight (Settings → Workout, core/warmup-ramp.ts):
  // 'off', 'compounds' or 'all'. Absent reads as off, the way every plan worked before.
  warmupAuto: 'off',
  // Where "last time" is read from (Settings → During a workout, core/history.ts lastAcrossRoutines,
  // #770): 'routine' is the routine's own last session of the exercise, as it has been since #216;
  // 'any' is its newest session in any workout. Absent reads as 'routine'.
  lastFrom: 'routine',
  // The rule of a reps exercise whose routine sets none (Settings → Fine-tuning, core/progression.ts
  // profileRule). Absent reads as 'linear' too, the way the app always behaved.
  progDefault: 'linear',
  // What the line under an exercise holds today's rows against (#173, views/workout/past.ts): 'last'
  // is the last time in that routine, 'best' the best set of the exercise ever logged. Tapping
  // the line switches it. Absent reads as 'last', the line as it always was.
  logRef: 'last',
  // Structural Balance (views/StructuralBalance.tsx): which built-in ratio template is active,
  // and per-role exercise overrides keyed by `${templateId}:${roleId}` — see
  // lib/structuralBalance.ts's overrideKey(). An override (`{ id, _ts }`, `id: null` once
  // cleared) replaces that role's curated exercise-id whitelist with a single user-chosen
  // exercise id; the stamp is what lets a sync keep the choice made last (core/sync-merge.ts).
  balanceTemplate: DEFAULT_TEMPLATE_ID,
  balanceOverrides: {}
} satisfies Partial<State> & Record<string, unknown>

export function clone<T>(o: T): T {
  return JSON.parse(JSON.stringify(o)) as T
}

// A copy started from nothing on this device.
export function freshState(): State {
  return asState(clone(DEF))
}

// Whether a copy holds anything of its own worth keeping over another: workouts, routines,
// weigh-ins and custom exercises. A custom exercise is all a new guest may have made — with its
// photo or video, which the server counts as unreferenced until the state that names it lands —
// so a profile created from such a copy takes it at once, like one holding a workout.
export function hasData(st: Partial<State>): boolean {
  return !!(
    (st.workouts || []).length ||
    (st.routines || []).length ||
    (st.bodyweight || []).length ||
    (st.customEx || []).length ||
    ((st.measurements as unknown[] | undefined) || []).length ||
    Object.values(st.exAliases || {}).some(v => Array.isArray(v) && v.length)
  )
}
