// The app's data, as types. This is the shape the profile document has
// on every path: the store, sync, backups, the watch bridge, the MCP server. It grows as files move
// to TypeScript: a field goes in when a converted file reads it, with the meaning the code gives it.
// Older profiles miss newer fields, so almost everything is optional; readers fall back as the
// JavaScript always did. The index signatures keep the parts not described yet usable as `unknown`.

/** A calendar day, 'YYYY-MM-DD', in the profile's own time zone. */
export type ISODate = string
/** Milliseconds since the epoch. */
export type Millis = number
export type WeightUnit = 'kg' | 'lb'
/** What a dumbbell weight means (dumbbells.ts): as entered, one bell, or both together. */
export type DbLoad = 'as' | 'each' | 'total'

/** Prep or the real thing (workout-model.ts phaseForSet). Legacy rows say `warmup: true`. */
export type SetPhase = 'work' | 'warmup'
/** What shape a row is beyond warm-up/work (docs/design/SET_TYPES.md). */
export type SetShape = 'straight' | 'dropset' | 'restpause'
/** How an exercise is measured: weight × reps, a timed hold, cardio, or a carry over metres. */
export type SetMode = 'reps' | 'time' | 'cardio' | 'distance'

/** A weight drop after a drop set's main set: extra work on top of the row's own w × r. */
export interface Drop {
  w?: number | null
  r?: number | null
}
/** A rest-pause burst: a breakdown of the row's own `r`, never extra on top of it. */
export interface Cluster {
  r?: number | null
  restSec?: number | null
}

/** One set row in a workout entry. */
export interface SetRow {
  /** Weight in the profile's unit; null for bodyweight or not entered. */
  w?: number | null
  /** Reps. For a rest-pause row the total across every burst. */
  r?: number | null
  /** Seconds, for timed holds (and cardio minutes are stored as seconds too). */
  sec?: number | null
  /** Metres, for carries and sleds. */
  m?: number | null
  done?: boolean
  /** When it was ticked (lib/exercise-time.ts reads the gaps). */
  at?: Millis
  phase?: SetPhase | string
  /** Legacy warm-up flag, read only when `phase` is missing. */
  warmup?: boolean
  type?: SetShape | string
  drops?: Drop[]
  clusters?: Cluster[]
  /** A cluster set rides on the rest-pause shape with this flag for its name. */
  cluster?: boolean
  rir?: number | null
  rpe?: number | null
  failure?: boolean
  /** A per-side (unilateral) row's two limbs (issue #60); the row's own w/r/done mirror them. */
  sides?: { L: SetRow; R: SetRow }
  /** 'manual' when the load was changed by hand, so a cascade leaves it alone. */
  weightOrigin?: string
  /** A back-off set after the top sets (effort-target.ts): extra work, never what progression reads. */
  backoff?: boolean
  /** During a session: the planned weight of an open set made lighter for its RPE target (effort-target.ts). */
  rpeFrom?: number | null
  /** A warm-up whose load, reps or length was set by hand (#525). */
  edited?: boolean
  /** A rest-pause row's activation set taken to the bursts. */
  act?: boolean
  /** Cardio: minutes, speed, incline and level. */
  min?: number | null
  speed?: number | null
  /** A cardio set's distance in km, when it was logged by distance (distance.ts). */
  km?: number | null
  incline?: number | null
  level?: number
  /** The set's colour tag, the lifter's own code (set-tags.ts). */
  tag?: string
  /** A timed per-side hold's limb: plain rows tagged L or R (history.ts buildSets). */
  side?: 'L' | 'R' | string
  /** A pyramid's Max set (pyramid.ts). */
  max?: boolean
  /** A warm-up rung's share of the work weight, and whether it is one (warmup-snap.ts). */
  wp?: unknown
  wb?: boolean
  /** A note on this one set (set-notes.ts). */
  note?: string
  /** The set's own rest after it, from its menu (supersetFlow.ts ownSetRest). */
  restSec?: number | null
  /** The set's own tempo, over the plan's (lib/tempo.ts). */
  tempo?: string | number | null
  [key: string]: unknown
}

/** One exercise in a workout, with its sets. `id` is the exercise's catalogue or custom id. */
export interface Entry {
  id: string
  sets: SetRow[]
  /** The name it was logged under, for an exercise not in the catalogue (an import, a deleted custom one). */
  n?: string
  note?: string
  /** The note is about next time: shown again when the exercise comes up (history.ts pinnedNoteFor). */
  notePin?: boolean
  /** What the session prescribed, frozen onto the entry. */
  target?: ExCfg | null
  /** The routine's own plan for it, before progression moved the target (progression.ts plannedOf). */
  planned?: ExCfg | null
  /** Superset id shared by adjacent entries; a circuit may be one entry (`sgCircuit`). */
  sg?: string
  /** A circuit's settings (lib/circuit.ts); a circuit may be one exercise. */
  sgCircuit?: Record<string, unknown>
  /** In a running session: it joined its superset halfway, this many sets ahead of the others' rounds (live-supersets.ts). */
  ahead?: number
  /** The routine this entry was planned by (history.ts entryRoutineId). */
  rid?: string | null
  /**
   * In a running session: which exercise of the routine `rid` it is, the `nth` (from 0) `of` those with this `id`, however it
   * was moved since. A swap keeps it. Null for one that was added; missing in a session started before #573 (routines.ts routineSlotIndex).
   */
  place?: { id: string; nth: number; of: number } | null
  /** Kept out of progression, frozen from its routine's excludeFromProgression. */
  noProg?: boolean
  /** In a running session: skipped, so its open sets are off until it is brought back (cut-sets.ts). */
  skipped?: boolean
  /** How many of its planned sets were cut for time: neither done nor missed (cut-sets.ts). */
  cut?: number
  /** Made easier for the day (easy-session.ts): it says nothing about the next targets (cut-sets.ts leavesNoTrace). */
  easy?: boolean
  /**
   * In a running easy session: the planned top sets, taken out until they are brought back, and how many work sets go
   * before them. `lighter`: the weight each other set was given and its planned one, when a planned step up was left out.
   */
  optional?: { at: number; sets: SetRow[]; lighter?: { w: number; from: number }[] | null } | null
  /** A legacy record's top weight, from before every row carried its load. */
  topW?: number | null
  /** The coach's or planner's rows it was built from, as stored (session-targets.ts). */
  sessionTarget?: unknown
  [key: string]: unknown
}

/** A planned intensifier on an exercise (history.ts applyIntensifierPlan). */
export interface Intensifier {
  type?: 'dropset' | 'restpause' | 'cluster' | string
  /** A drop set's drops: on every work set, or 'last'. */
  on?: string
  count?: number
  pct?: number
  restSec?: number
  totalReps?: number
  size?: number
  [key: string]: unknown
}

/** A logged (or running) session. */
export interface Workout {
  id: string
  /** The day it counts for. */
  d: ISODate
  start?: Millis
  end?: Millis
  name?: string
  /** Body weight that day, when known. */
  bw?: number | null
  /** The routines it was started from; empty for freestyle. */
  routineIds?: string[]
  /** Before routineIds (one routine per session). */
  routineId?: string | null
  note?: string
  entries: Entry[]
  /** Volume as Finish stores it. */
  vol?: number
  /** The exercises it set a personal record on, as judged when it was logged (workout-date.ts). */
  prs?: string[]
  /** Its photos and videos (media-refs.ts MediaRef), as stored: read through workoutMediaOf. */
  media?: unknown[]
  /** A legacy whole-workout flag: every entry kept out of progression. */
  excludeFromProgression?: boolean
  /** The running session is an edit of this logged one (lib/session-edit.ts). */
  editingWorkoutId?: string | null
  /** The edited record's note, name and body weight when the editor opened (lib/session-edit.ts). */
  editBase?: Record<string, unknown>
  /** The running session's entry on screen. */
  cur?: number
  /** A past workout logged on the workout screen: no rest timers (backfill.ts). */
  backfill?: Backfill | null
  /** When the running workout was paused (missing while it runs). */
  pausedAt?: Millis
  /** How long it stood paused in all. It began that much before `start` (workout-pause.ts). */
  pausedMs?: number
  /** Done short on time: the minutes picked (short-session.ts). It never counts as a miss (cut-sets.ts saysNothing). */
  short?: number
  /** An easy session (easy-session.ts), all of it or from halfway. It is never a miss, and moves no target. */
  easy?: boolean
  /** The gym the session is at (lib/gym-inventory.ts). */
  gym?: { id?: string; name?: string } | null
  [key: string]: unknown
}

/** One warm-up row of your own: the bar (wb), a share of the work weight (wp) or a weight (w), for r reps. */
export interface WarmupRow {
  wb?: boolean
  wp?: number
  w?: number
  r: number
}

/** Lighter sets after the top ones: how many, how much lighter in percent, at how many reps (effort-target.ts). */
export interface BackoffSets {
  sets: number
  pct: number
  reps: number
}

/** A planned exercise's settings, as a routine slot, a session's target, or a freestyle config. */
export interface ExCfg {
  id?: string
  sets?: number
  reps?: number
  repsMin?: number
  setsMax?: number
  sec?: number
  m?: number
  note?: string
  mode?: SetMode | string
  /** Load, and the top of a rep range when it is not `reps`. */
  weight?: number | null
  repsMax?: number | null
  /** Cardio. */
  min?: number
  speed?: number
  incline?: number | null
  level?: number | null
  /** Per side, and no load of its own (history.ts isPerSide, isBw). */
  side?: boolean
  bodyweight?: boolean
  /** An assistance machine: more weight is easier (exercises.ts isAssisted). */
  assisted?: boolean
  warmupSets?: number
  /** How it warms up: 'auto', 'own' (its own block, `warmupRows`), 'last' (what you logged last time) or 'none' (warmup-ramp.ts). */
  warmup?: string
  warmupRows?: WarmupRow[]
  /** No rest timer after its sets (supersetFlow.ts ownExerciseRest). */
  restOff?: boolean
  /** Backup exercises for the slot, and each one's own settings (routines.ts). */
  subs?: string[]
  subCfg?: Record<string, ExCfg>
  /** Progression policy; 'off' for none. */
  prog?: string | null
  bands?: unknown
  intensifier?: Intensifier | null
  /** Reps per set, or 'max' for as many as you can (pyramid.ts PyramidStep). */
  pyramid?: (number | 'max')[]
  /** The list kept while the pyramid toggle is off, until Save (sheets/ExConfigSheet.tsx). */
  pyramidDraft?: (number | 'max')[]
  dbLoad?: DbLoad | null
  lastToFailure?: boolean
  sg?: string
  /** A circuit's settings (lib/circuit.ts); a circuit may be one exercise. */
  sgCircuit?: Record<string, unknown>
  /** The lifting tempo, '3-1-1-0' (lib/tempo.ts). */
  tempo?: string | number | null
  /** The load step (or seconds, for a hold); the catalogue's when missing (progression.ts weightIncrement). */
  inc?: number | null
  deloadFactor?: number | null
  /** Rest between sets, and shorter rests' floor (progression.ts densityRestOf). */
  restSec?: number
  restMin?: number
  /** On a session's target: triple progression's per-set aims, the undulating day, the back-off step. */
  rowReps?: number[]
  dup?: number
  backoffStep?: number
  /** Back-off sets: each set one step lighter than the one before (backoff.ts). */
  backoff?: boolean
  /** Back-off sets with a count, weight and reps of their own, after `sets` top sets; never with `backoff`. */
  backoffSets?: BackoffSets
  /** The effort to aim for, as RPE 6 to 10 (effort-target.ts). */
  rpeTarget?: number
  /** Rests of their own: into the next exercise, after a warm-up, between the sides (supersetFlow.ts). */
  nextRestSec?: number
  nextRestOff?: boolean
  warmupRestSec?: number
  warmupRestOff?: boolean
  sideRestSec?: number
  sideRestOff?: boolean
  /** A hold that starts by itself, this exercise's own say (lib/auto-holds.ts). */
  autoHold?: boolean
  /** The countdown before its holds, in seconds, 0 for none; the profile's without one (lib/auto-holds.ts). */
  countInSec?: number
  /** A pyramid's rest and weight per set (pyramid.ts). */
  pyramidRest?: number[]
  pyramidWeight?: number[]
  [key: string]: unknown
}

/** An exercise in a routine, with its plan. */
export interface RoutineSlot extends ExCfg {
  id: string
}

export interface Routine {
  id: string
  name: string
  emoji?: string | null
  ex: RoutineSlot[]
  /** Plan's folder for it (a block, a goal, or Archive). */
  folder?: string | null
  /** Starred: listed first (lib/routine-favs.ts). */
  fav?: boolean
  /** The routine's progression policy for exercises that set none (progression.ts policyFor). */
  prog?: string
  /** A deload or rehab routine: its sessions stay out of progression (session-start.ts). */
  excludeFromProgression?: boolean
  [key: string]: unknown
}

/** 0 (Sunday) to 6, as Date#getDay. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6

/** One day's check-in: the answers given, 1 (wrong) or 5 (fine), and what is kept beside them (the app's lib/daily-form.ts).
    Days from before #631 also have 2 to 4. */
export interface DayFormEntry {
  /** Only what was said. The hours measured are `sleepHours`, or State.nightHours. */
  sleep?: number
  energy?: number
  fresh?: number
  calm?: number
  lighter?: 'load' | 'sets'
  sleepHours?: number
  sleepTapped?: boolean
  /** Where it is sore: places by id (the app's lib/sore-spots.ts). One that is missing was not said to be fine. */
  where?: string[]
  /** When the muscles were answered. */
  freshAt?: Millis
  _ts: Millis
}

/** The profile document (store/profile/defaults.ts DEF overlaid with what was saved). */
export interface State {
  unit?: WeightUnit
  /** First day of the week: 1 (Monday, the default) or 0 (Sunday). */
  weekStart?: number
  workouts: Workout[]
  routines: Routine[]
  /** Weekday plan: which routines each weekday holds. */
  week?: Record<string, string[] | string | undefined>
  /** Weekdays (0 to 6) trained one routine at a time, `true` when apart (lib/day-sessions.ts). */
  weekApart?: Record<string, unknown>
  /** Per-date overrides: a routine id, 'rest', or a pinned queue session. */
  dayPlan?: Record<ISODate, string>
  /** From when a workout counts for the day its routine was planned for, by '<iso>:<routine id>' (day-plans.ts). */
  planSince?: Record<string, Millis>
  /** The running session, if any. */
  active?: Workout | null
  /** Water tracking on Food and Home (Settings → Food); false hides it, the drinks stay. */
  showWater?: boolean
  /** "What fits now" at the end of today's diary (Settings → Food, or its ×); false hides it. */
  showFits?: boolean
  /** Every meal on the diary starts as one line (Settings → Food); false starts them open. */
  foldMeals?: boolean
  /** The week and month recap card (Settings → Look & Home); false switches it off. */
  recap?: boolean
  /** The recap its × put away, by its key ('w:YYYY-MM-DD' or 'm:YYYY-MM'). */
  recapSeen?: string | null
  /** Favourite exercises (catalogue or custom ids), floated to the top of pickers (lib/favourites.ts). */
  favEx?: string[]
  /** The workout screen's optional control groups, by name (lib/workout-controls.ts). */
  wc?: Partial<Record<string, boolean>>
  /** Your own exercises. */
  customEx?: Exercise[]
  /** Exercises hidden one by one, or kept shown under a rule: id -> { hidden, _ts } (exercise-hiding.ts). */
  exHidden?: Record<string, { hidden?: boolean | null; _ts?: number } | null | undefined>
  /** Whole filters hidden at once ("every yoga exercise"): rule key -> { hidden, _ts } (exercise-hiding.ts). */
  exHideRules?: Record<string, { hidden?: boolean | null; _ts?: number } | null | undefined>
  /** The confirmed working weight per exercise id. */
  exWeights?: Record<string, { w?: number; [key: string]: unknown } | undefined>
  /** Gyms and the kit each one has. */
  equipProfiles?: EquipProfile[]
  /** The gym in use. */
  activeEquipId?: string | null
  /** Other names a built-in exercise is found by, by exercise id. */
  exAliases?: Record<string, string[]>
  /** Which of its names an exercise is shown by (null: its own), by exercise id. */
  exShownName?: Record<string, string | null>
  /** Home and Stats card order and visibility, by page (lib/page-layout.ts). */
  layout?: unknown
  /** The Stats links switched off, by id (lib/page-layout.ts). */
  statsLinksOff?: unknown
  /** The accent colour's key, and the hex of one's own (accent.ts). */
  accent?: string
  accentCustom?: string | null
  /** The sound at the end of a rest, and of a hold (lib/user-sounds.ts, lib/sound.ts). */
  restSound?: unknown
  holdSound?: unknown
  /** The old switch for the classic beeps, kept in step with restSound. */
  classicChime?: unknown
  restSoundByKind?: unknown
  /** The phone's notification sound for each kind of reminder (lib/reminder-sounds.ts). */
  reminderSounds?: unknown
  /** Each exercise's own meaning of a dumbbell weight, stamped (dumbbells.ts). */
  dbLoad?: Record<string, { mode?: DbLoad | null; _ts?: number } | undefined>
  /** The dumbbells owned per unit, and the "I own none" switch (dumbbells.ts). */
  dumbbells?: Partial<Record<WeightUnit, { weights?: number[]; _ts?: number }>> & {
    none?: { on?: boolean; _ts?: number }
  }
  /** A machine's own weight stack, per exercise id (dumbbells.ts). */
  stackWeights?: Record<string, { unit?: WeightUnit; weights?: number[]; _ts?: number } | undefined>
  /** The plate sizes an exercise (or every bar lift, under 'bar') is loaded with (plates.ts plateUseFor). */
  plateUse?: Record<string, { unit?: WeightUnit; sizes?: number[]; _ts?: number } | undefined>
  /** Your bands (bands.ts) and ladders (ladders.ts), read through their own helpers. */
  bands?: unknown
  ladders?: unknown
  /** The saved rotation (rotation.ts); the live pass is S.queue (queue.ts). */
  rotation?: Rotation | null
  /** The live pass of a coach week or your rotation, as stored: read it through queue.ts queueOf. */
  queue?: Queue | null
  /** Holds Rotation selected before it has a queue (rotation.ts scheduleModeOf). */
  scheduleMode?: string | null
  /** Training programmes by id, as stored (programmes.ts normalizeProgramme reads them). */
  programmes?: Record<string, unknown>
  /** The running programme (programmes.ts). */
  programme?: ProgrammeRun | null
  /** Settings → Workout → Last time means: 'any' workout, else the same routine. */
  lastFrom?: string
  /** The progression rule for a reps exercise whose routine sets none (progression.ts profileRule). */
  progDefault?: string
  /** The progression rules switched off in Settings: not offered any more (progression.ts offeredRules). */
  rulesOff?: string[] | null
  /** "Short on time" stays on for the next workouts, at these minutes, until it is switched off (short-session.ts). */
  shortMin?: number | null
  /** Offer what the last workout skipped or didn't get to at the next one: only when true (the app's lib/leftovers.ts). */
  offerUnfinished?: boolean
  /** The timed modes switched off in Settings: not offered any more (the app's lib/circuit/offered.ts). */
  timersOff?: string[] | null
  /** The default rest between sets, in seconds: accessories', and main lifts' (rest-defaults.ts). */
  restSec?: number
  compoundRestSec?: number
  /** Main lift or accessory, your own say per exercise, stamped (lift-kind.ts). */
  liftKind?: Record<string, { kind?: string | null; _ts?: number } | undefined>
  /** Home's recovery tips (lib/recovery-hint.ts): false switches them off; the day the card was put away. */
  recoveryHint?: boolean
  recoveryHintDay?: string | null
  /** The daily check-in (the app's lib/daily-form.ts): its switch, undefined until asked once; its days, by date; the
      day it was put away; from which day it was on or off; and hours slept that came in after the answer. */
  dailyForm?: boolean
  dayForm?: Record<string, DayFormEntry | undefined>
  dailyFormDay?: string | null
  dailyFormOn?: Record<ISODate, boolean>
  nightHours?: Record<ISODate, number>
  /** The standing note per exercise id. */
  exNotes?: Record<string, string | undefined>
  /** Exercises logged with bands (bands.ts usesBands). */
  bandEx?: unknown
  /** Weigh-ins, oldest first: a day with its readings (weigh-ins.ts). */
  bodyweight?: Weighin[]
  /** The deleted ones, by the reading's id, so that no copy of one comes back (weigh-ins.ts removeWeighIn). */
  weighInsGone?: Record<string, WeighInGone | undefined>
  /** Count body weight into bodyweight lifts' volume (bw-load.ts). */
  volumeBodyweight?: boolean
  /** An exercise's own bar weight, in the profile's unit; 0 is no bar (bar.ts, ex-unit.ts). */
  barWeights?: Record<string, number | undefined>
  /** Your own bar weight per bar type, kept per unit (bar.ts). */
  barDefaults?: Partial<Record<string, Partial<Record<string, number>>>>
  /** The profile picture (lib/avatar.ts): a photo's MediaRef `m`, or a built-in `preset`. */
  avatar?: { m?: unknown; preset?: string }
  /** For the strength levels, the body calculators and the food targets: 'male' or 'female', year, cm. */
  sex?: string
  birthYear?: number
  heightCm?: number
  /** The heart rate zones as somebody set them (heart-zones.ts); null works them out. */
  heartZones?: { limits?: [number, number, number]; highest?: number } | null
  /** The body figure and sex-specific standards ('female' or 'male'). */
  body?: string
  /** Body values, by key: what the health hub says beside the weigh-ins here (lib/health-read.ts addBodyComp). */
  bodyComp?: Record<string, BodyCompRecord | undefined>
  theme?: string
  /** The dark theme's background and the accent of both themes, by key (packages/theme lookOf). */
  themeBackground?: string
  themeAccent?: string
  sound?: boolean
  /** The goal weight on the body-weight card, in the profile's unit. */
  targetW?: number | null
  /** The training reminder (Settings → Reminders). */
  reminder?: { on?: boolean; time?: string; tz?: string | null; nudge?: boolean; tone?: string; [key: string]: unknown }
  /** The supplement and meal reminders (Settings → Reminders and Food; core/food-reminders.ts cleanFoodReminders).
      Missing, or any part missing, is the default: supplements on, every meal off at its usual time. */
  foodReminders?: {
    supplements?: boolean
    meals?: Partial<Record<'breakfast' | 'lunch' | 'dinner', { on?: boolean; time?: string }>>
    [key: string]: unknown
  }
  /** Phone only: a copy of the profile into a backup file each day. */
  autoBackup?: boolean
  /** Body measurements, oldest first: one entry per day, or two where two devices each made one (measurements.ts). */
  measurements?: MeasurementEntry[]
  customMeasurements?: CustomMeasurement[]
  /** The guided rounds by day: what was picked, the single tries, what was skipped (measure-round.ts). */
  measureRounds?: Record<ISODate, MeasureRound | undefined>
  /** Where the tape was, by spot: a picture and a note (measure-place.ts). */
  measureSpots?: Record<string, MeasureSpot | undefined>
  /** The measurement fields shown in the form, by key; absent means the defaults. */
  measurementEnabled?: string[] | null
  /** The length unit for measurements, when it differs from the weight unit's. */
  measureUnit?: string | null
  /** Rest after a warm-up set (rest-defaults.ts warmupRestChoice) and before the next exercise, when picked. */
  warmupRestSec?: number
  nextRestSec?: number
  /** The countdown before a timed set, in seconds, 0 for none (lib/auto-holds.ts countInSecFor). */
  countInSec?: number
  /** Display preferences (motion, text size) the devices share (lib/device-prefs-sync.ts). */
  prefs?: { display?: unknown; [key: string]: unknown }
  /** Which weigh-in of a day counts: 'first', 'last' or 'avg' (weigh-ins.ts). */
  bwDaily?: string
  /** Per cardio exercise, whether it is logged by speed or by distance (distance.ts). */
  cardioBy?: Partial<Record<string, unknown>> | null
  /** Hints already shown, so each shows once. */
  hints?: Record<string, boolean | undefined>
  /** The rest between a rest-pause set's bursts, in seconds. */
  restPauseSec?: number
  /** When this device last changed the copy (store/profile/saving.ts persist), by its clock. */
  _ts?: Millis
  /** The server write this copy came from (store/profile/owed.ts writeSync). */
  _wid?: string
  /** The last unit switch: when, and whether it converted the stored weights (Settings → unit). */
  unitSet?: { at?: Millis; convert?: boolean }
  /** What a "Reset everything" of a version before the lists took, and when; only Health Connect reads it now
      (lib/health-connect.ts deletedIn). */
  resetAt?: Millis
  resetIds?: Record<string, string[]>
  /** Structural balance: the table shown (lib/structuralBalanceTemplates.ts). */
  balanceTemplate?: string
  /** Structural balance: each role's chosen exercise, keyed "template:role" (lib/structuralBalance.ts). */
  balanceOverrides?: Record<string, BalanceOverride | undefined>
  [key: string]: unknown
}

/** One role's chosen exercise, `id: null` once back on its default; a bare id from the first builds. */
export type BalanceOverride = string | { id: string | null; _ts?: Millis }

/** A deleted weigh-in: when it was taken and what it said, as far as that is known, and when it was deleted. */
export interface WeighInGone {
  t?: Millis
  kg?: number
  _ts?: Millis
}

/** One day of weigh-ins (S.bodyweight): its weight in the profile's unit, and when. */
export interface Weighin {
  d: ISODate
  /** Null for a day whose readings can't be read (weigh-ins.ts). */
  w: number | null
  t?: Millis
  [key: string]: unknown
}

/** A rotation of routines (rotation.ts): its sequence may hold repeats and 'rest' days. */
export interface Rotation {
  id: string
  sequence: string[]
  label: string
  /** Where the running segment starts in the sequence, for a loop with rests or repeats. */
  at?: number
}

/** A gym and its kit (Settings → Equipment; lib/equipment.ts, lib/machine-kinds.ts). */
export interface EquipProfile {
  id: string
  name?: string
  /** Equipment values it has. */
  equipment?: string[]
  /** Machine kinds it has (lib/machine-kinds.ts); missing: no refinement. */
  machines?: string[]
  /** Which accessory checklist it was saved with (lib/equipment.ts ACC_V). */
  accV?: number
  /** Your own kit it has, by name (lib/equipment.ts). */
  kit?: string[]
  [key: string]: unknown
}

/** A catalogue or custom exercise (exercises.ts EXIDX, S.customEx). */
export interface Exercise {
  id: string
  /** Name, in English; shown through the exercise-name lookups (format.ts). */
  n: string
  /** Body part, target muscle and equipment keys. */
  bp?: string
  tg?: string
  eq?: string
  /** A custom exercise's link. */
  url?: string
  /** A custom exercise's own photo or video, as stored (media-refs.ts normalizes it). */
  media?: unknown
  custom?: boolean
  /** exOr's stand-in for an id the catalogue lacks. */
  missing?: boolean
  /** Main muscle group and secondary muscles (catalogue words). */
  mg?: string
  sm?: string[]
  /** Catalogue category (strength, stretching, …; exercises.ts CATEGORIES). */
  cat?: string
  /** Movement pattern and mechanics, where the catalogue has them (scripts/catalogue/validate.mjs PATTERNS, #251). */
  pt?: string
  mc?: 'compound' | 'isolation'
  /** The muscle model a custom exercise was saved under (muscles.ts MUSCLE_MODEL). */
  mv?: string | number
  /** Your own kit a custom exercise needs (lib/equipment.ts kitOf). */
  kit?: string[]
  /** Only ever held (a plank), or measured in metres (a carry): set to 1 in the catalogue. */
  hd?: number
  ds?: number
  /** Machine kind (lib/machine-kinds.ts). */
  mk?: string
  /** An assistance machine (more weight is easier); overrides the name rule either way. */
  assisted?: boolean
  /** Steps and a description, for a custom exercise or an older plan file. */
  st?: string[]
  desc?: string
  /** Muscle map layer (catalogue muscleMap). */
  primaries?: string[]
  secondaries?: string[]
  [key: string]: unknown
}

/** One body value: a BodyKind and its number in that kind's unit (body-values.ts; S.bodyComp values). */
export interface BodyCompRecord {
  k: string
  t: Millis
  v: number
  /** Its day, decided once on the phone that read it (lib/body-fat.ts dateBodyComp). */
  d?: ISODate
  /** Where it came from: 'hc' Health Connect, 'ah' Apple Health. */
  src?: string
  [key: string]: unknown
}

/** The running programme (S.programme, programmes.ts): which one, since when, and the plan it replaced. */
export interface ProgrammeRun {
  id?: string
  startedOn?: ISODate
  pausedOn?: ISODate
  /** The round it is in, and the %1RM points every round so far added. */
  cycle?: number
  bump?: number
  /** The schedule from before the programme, put back when it ends. */
  saved?: {
    week?: State['week']
    scheduleMode?: string | null
    rotation?: Rotation | null
    pass?: boolean
  } | null
  [key: string]: unknown
}

/** A field the person added (S.customMeasurements). */
export interface CustomMeasurement {
  id: string
  name: string
  enabled?: boolean
  unit?: string
}
/** A custom field's reading in an entry. */
export interface OtherReading {
  id: string
  name: string
  value: number | null
  unit?: string
}
/** One spot of a guided round: what the tape said each time, in cm, or that it was left out. */
export interface RoundSpot {
  tries?: number[]
  skipped?: boolean
}
/** A day's guided round (S.measureRounds). */
export interface MeasureRound {
  picked: string[]
  spots: Record<string, RoundSpot>
  _ts: Millis
}
/** Where the tape was at one spot (S.measureSpots): the picture's MediaRef `m`, and a note. */
export interface MeasureSpot {
  m?: unknown
  note?: string
  _ts: Millis
}
/** One day's measurements (S.measurements), built-in fields by key. */
export interface MeasurementEntry {
  /** Its own, from when it is made; it never changes. */
  id?: string
  d: ISODate
  t: Millis
  note?: string
  other: OtherReading[]
  [key: string]: unknown
}

/** S.queue as stored (queue.ts, see its header). */
export interface Queue {
  ids: string[]
  since?: number
  startsOn?: string
  label?: string
  strict?: boolean
  rotationId?: string
  /** For a loop that runs in parts: since when (ms) a workout counts for each of its routines, also those of a later part
      (rotation.ts, "TRAINED AHEAD"). A routine that is not in it counts since `since`. */
  from?: Record<string, number>
  [key: string]: unknown
}

/** A session being logged after the fact (the running session's `backfill`, backfill.ts). */
export interface Backfill {
  durationMin?: number
  /** The logged workout this one replaces, when it is an edit. */
  replaceId?: string | null
}
