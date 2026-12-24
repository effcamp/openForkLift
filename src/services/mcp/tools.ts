/* The read-only tools. Each handler returns JSON; labels.ts pre-substitutes any
   {0}/{1} template the lib returns so the LLM gets final text, not template strings.
   ISO dates are validated on the way in; the handlers never see 'yesterday'. */
import { isEasy, isShort } from '@forklift/core/cut-sets'
import { backoffSetsOf, rpeTargetOf } from '@forklift/core/effort-target'
import { z } from 'zod'
import { defineTool } from './tool.ts'
import { getState, getRevision } from './state.ts'
import { setNoteOf } from '@forklift/core/set-notes'
import { setTagCell } from '@forklift/core/set-tags'
import { textOf } from '@forklift/core/text'
import { speedUnitOf } from '@forklift/core/speed'
import { fmt, setLabel, exLine, muscleName, policyName, friendlyDuration, ratio, muscleOrder } from './labels.ts'
import {
  modeOf,
  workoutVolume,
  setsDone,
  setUnitsTotal,
  effectiveRoutine,
  effectiveRoutineIds,
  lastEntryFor,
  workoutAt
} from '@forklift/core/history'
import { queueView, queueNext, pinState } from '@forklift/core/queue'
import { comingDays, daysOfLoop } from '@forklift/core/coming-days'
import { exOr, withCustom, allExercises, searchScore, CATEGORIES } from '@forklift/core/exercises'
import { hiddenIds } from '@forklift/core/exercise-hiding'
import { isWarmupRow, isFailureSet } from '@forklift/core/workout-model'
import { bestSetOf, best1RM, e1rmSeries, DEFAULT_FORMULA, REP_CAP } from '@forklift/core/onerm'
import { loadOfWorkouts, rankOf, levelsOf } from '@forklift/core/muscles'
import { policyFor, profileRule } from '@forklift/core/progression'
import { buildSessionEntries, startsFromLast, type SessionPlan as Plan } from '@forklift/core/session-start'
import { programmesOf, programmeStatus, programmeRoutineIds } from '@forklift/core/programmes'
import { readingsOf, dailyModeOf } from '@forklift/core/weigh-ins'
import { bodyDaysOf } from '@forklift/core/scale-log'
import { changeSince, scaleCourses, type Courses } from '@forklift/core/scale-course'
import { BODY_KINDS, BODY_VALUES, type BodyKind } from '@forklift/core/body-values'
import {
  MEASUREMENT_FIELDS,
  MEASUREMENT_KEYS,
  builtinUnit,
  normalizeMeasurementsState,
  sameMeasurementKind
} from '@forklift/core/measurements'
import { changeBetween } from '@forklift/core/measure-error'
import { addDays, dayOf, isDay, startOfDay, today, weekdayOf } from '@forklift/core/time'
import { t } from './i18n.ts'
import { McpError } from './api-client.ts'
import type { Slot } from './labels.ts'
import type { Entry, Exercise, Routine, SetRow, State, Weekday, Workout } from '@forklift/core/model'
import type { WeighInDay } from '@forklift/core/weigh-ins'

/* ---------- types ---------- */

/** A routine with the fields these tools read. */
interface ProfileRoutine extends Routine {
  ex: Slot[]
  excludeFromProgression?: boolean
}
/** A logged session with the fields these tools read. */
interface ProfileWorkout extends Workout {
  prs?: string[]
}
/** The profile as these tools read it. */
export interface ProfileState extends State {
  routines: ProfileRoutine[]
  workouts: ProfileWorkout[]
  bodyweight?: WeighInDay[]
  /** The confirmed working weight per exercise. */
  exWeights?: Record<string, { w?: number } | undefined>
}
/** An exercise as these tools read it: a catalogue or custom one, with its category. */
type Ex = Exercise
/** One set's best estimate (lib/onerm.ts bestSetOf, best1RM). */
interface BestSet {
  est: number
  w: number
  r: number
  d?: string
}
/** One week of a programme (lib/programmes.ts). */
interface ProgrammeWeek {
  deload?: boolean
  rpe?: number | null
  /** Targets by exercise id, or by "routineId:exerciseId". */
  t?: Record<string, { pct?: number | null; rpe?: number | null }>
}
/** A saved programme (lib/programmes.ts): a rotation (`sequence`) or a weekday schedule (`days`). */
interface Programme {
  id: string
  name: string
  weeks: ProgrammeWeek[]
  sequence?: string[] | null
  days?: Record<string, string[]>
}

/** The profile of this call, typed as the tools read it. */
const stateOf = (): ProfileState | null => getState()
/** A tool's refusal: `code` is what kind (ENOENT, EINVAL). */
const fail = (code: string, message: string) => new McpError(code, message)

/* ---------- helpers ---------- */

// A 'YYYY-MM-DD' the calendar actually has. The regex alone let 2026-02-30 through, and a Date rolls
// that over to March 2, so preview_session answered for March 2 while echoing February 30 back as the
// date it had answered for. As a zod refine this is a -32602 at the SDK boundary instead of a
// confident wrong answer. Days are the profile's: state.ts puts the process in its zone first.
export const isoDate = () =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, t('date_format'))
    .refine(isDay, { message: t('invalid_date') })

// A custom exercise lives in S.customEx and is merged into EXIDX by registerCustom() at
// store load (useStore.ts:54). The MCP server deliberately never calls it: http.ts serves
// several profiles from one process behind withRemoteState, so mutating the module-global
// index would leak one profile's customs into another's reads.
const customOf = (id: string, S: ProfileState): Ex | undefined => (S.customEx ?? []).find(ex => ex.id === id)
// exOr's miss is a placeholder object, not null — callers that only need a name are fine
// with it, callers feeding muscle resolution are NOT. Use customOf directly there.
const exerciseOf = (id: string, S: ProfileState): Ex => customOf(id, S) ?? exOr(id)
// The session builder, though, reads each exercise's equipment and body part from that global
// index, so preview_session built a custom leg lift with the small load step where the app (which
// registers its customs) takes the larger one. It registers the profile's customs for the length
// of one synchronous build and takes them back out in the same call: nothing else, and no other
// profile's read, can run in between.
export function withCustomsIndexed<T>(S: Pick<ProfileState, 'customEx'>, build: () => T): T {
  return withCustom(S.customEx, build)
}

export function entryView(
  e: Entry & { target?: Partial<Slot> | null },
  S: ProfileState,
  speedUnit: string = speedUnitOf(S)
) {
  const ex = exerciseOf(e.id, S)
  // Spread id into the cfg the way every call site in the app does (Workout.tsx, Stats.tsx,
  // progression.ts) — the sheet saves a cardio target as {sets, min, speed} with no id and no
  // mode, so modeOf needs the id to fall through to isCardio(id).
  const cfg = { ...e.target, id: e.id }
  const mode = modeOf(cfg)
  return {
    id: e.id,
    name: ex.n,
    body_part: ex.bp || null,
    mode,
    target: e.target ?? null,
    // Planned sets cut for time: not done, and not a miss for progression either.
    ...((e.cut ?? 0) > 0 ? { sets_cut: e.cut } : {}),
    // Made easier for the day: progression, and "last time", go past it.
    ...(e.easy === true ? { made_easier: true } : {}),
    sets: (e.sets || []).map((s: SetRow) => ({
      done: !!s.done,
      // Cardio in the profile's speed unit (mph on an lb profile that never chose), as the app shows it.
      label: setLabel(e.id, { ...s, done: undefined }, cfg, speedUnit),
      // Taken to failure (the app's "F"): RIR 0 for effort when nothing was rated by hand.
      ...(isFailureSet(s) ? { failure: true } : {}),
      w: Number(s.w) || 0,
      r: Number(s.r) || 0,
      sec: Number(s.sec) || 0,
      min: Number(s.min) || 0,
      speed: Number(s.speed) || 0,
      // The set's own note (set menu → Note in the app), when it has one.
      ...(setNoteOf(s as { note?: unknown }) ? { note: setNoteOf(s as { note?: unknown }) } : {}),
      // The set's colour tag (set menu → Colour tag), the lifter's own code: "red", "blue", …
      ...(setTagCell(s) ? { color_tag: setTagCell(s) } : {})
    }))
  }
}

// Best estimate per exercise, mirroring the UI's PR table: every eligible set across history, biggest wins.
// It asks bestSetOf() rather than scanning the rows here, so this table and the per-exercise answer of
// estimate_1rm are the same reading of the same history. They were not while this scanned: a unilateral
// set is one row carrying both sides, so the row's `r` is L+R and went over the rep cap while bestSetOf
// read each side's own reps, and a row with one side still unchecked is not `done` here but is completed
// work for the limb that finished it. The exercise then had a 1RM and no line in the PR table at once.
// An assistance machine is left out the same way (issue #232): the load is the help you were given.
// Warm-ups are skipped for the same reason bestSetOf() skips them (onerm.ts): a heavy ramp row is not a
// record. Without this the coach's PR and the athlete's PR silently disagree for the same exercise.
function prTable(S: ProfileState, formula: string) {
  const byId = new Map<
    string,
    { exId: string; exName: string; bp: string | null; est: number; w: number; r: number; date: string }
  >()
  for (const w of S.workouts || []) {
    for (const e of w.entries || []) {
      const best = bestSetOf(e, formula)
      if (!best) continue
      const prev = byId.get(e.id)
      if (!prev || best.est > prev.est) {
        const ex = exerciseOf(e.id, S)
        // exId as well as exName: the consumer needs an id, not a name — exOr() treats any
        // string as both, so passing exName where exId belongs would silently "work" wrong.
        byId.set(e.id, { exId: e.id, exName: ex.n, bp: ex.bp || null, est: best.est, w: best.w, r: best.r, date: w.d })
      }
    }
  }
  return [...byId.values()].sort((a, b) => b.est - a.est)
}

/* ---------- the 8 tools ---------- */

/** list_routines — names + counts of each routine in the user's plan. */
export const listRoutines = defineTool({
  name: 'list_routines',
  description: t('tool_list_routines'),
  schema: {},
  handler: () => {
    const S = stateOf()
    if (!S) return noState()
    return {
      unit: S.unit || 'kg',
      // The profile's revision: what update_routine and delete_routine take as expected_revision.
      revision: getRevision(),
      routines: (S.routines || []).map(r => ({
        id: r.id,
        name: r.name,
        emoji: r.emoji || null,
        exercise_count: (r.ex || []).length,
        superset_groups: new Set((r.ex || []).map(e => e.sg).filter(Boolean)).size || 0,
        policy: policyFor(null, r, 'reps', profileRule(S)),
        exclude_from_progression: r.excludeFromProgression === true
      }))
    }
  }
})

type RoutineExercise = NonNullable<Routine['ex']>[number]

/** The rep targets of a routine's exercise: reps, a range, back-off sets, effort and pyramids. */
const repsView = (cfg: RoutineExercise, mode: string) => ({
  reps: mode === 'reps' ? cfg.reps || 0 : undefined,
  reps_min: mode === 'reps' && cfg.repsMin != null ? cfg.repsMin : undefined,
  // Lighter sets after the top ones (`sets` counts those), and the effort to aim for.
  backoff: (b => (b ? { sets: b.sets, percent: b.pct, reps: b.reps } : undefined))(backoffSetsOf(cfg)),
  target_rpe: rpeTargetOf(cfg) ?? undefined,
  reps_max: mode === 'reps' && cfg.repsMax != null ? cfg.repsMax : undefined,
  ...pyramidView(cfg, mode)
})

/** A pyramid's targets, one per set, with each set's own rest and weight. */
const pyramidView = (cfg: RoutineExercise, mode: string) => ({
  // Pyramid sets: one rep target per set, in order; 'max' is as many reps as possible.
  pyramid: mode === 'reps' && Array.isArray(cfg.pyramid) && cfg.pyramid.length ? cfg.pyramid : undefined,
  // Each pyramid set's own rest in seconds, 0 meaning the exercise's rest.
  pyramid_rest_sec:
    mode === 'reps' &&
    Array.isArray(cfg.pyramid) &&
    cfg.pyramid.length &&
    Array.isArray(cfg.pyramidRest) &&
    cfg.pyramidRest.length
      ? cfg.pyramidRest
      : undefined,
  // Each pyramid set's own planned weight (#445), 0 meaning it starts from that set last time.
  pyramid_weight:
    mode === 'reps' &&
    Array.isArray(cfg.pyramid) &&
    cfg.pyramid.length &&
    Array.isArray(cfg.pyramidWeight) &&
    cfg.pyramidWeight.length
      ? cfg.pyramidWeight
      : undefined
})

/** The time and cardio targets of a routine's exercise. */
const timeView = (cfg: RoutineExercise, mode: string) => ({
  sec: mode === 'time' ? cfg.sec || 0 : undefined,
  min: mode === 'cardio' ? cfg.min || 0 : undefined,
  minutes: mode === 'cardio' ? cfg.min || 0 : undefined,
  // The editor treats an unset/zero speed as its 8 km/h default. Report that effective target
  // so it agrees with the summary and the session the app opens.
  speed: mode === 'cardio' ? cfg.speed || 8 : undefined,
  speed_unit: mode === 'cardio' ? 'kmh' : undefined,
  incline: mode === 'cardio' && cfg.incline != null ? cfg.incline : undefined
})

/** get_routine — the full exercise list for one routine, including set/rep targets. */
export const getRoutine = defineTool({
  name: 'get_routine',
  description: t('tool_get_routine'),
  schema: { routine_id: z.string().min(1).describe(t('arg_routine_id')) },
  handler: ({ routine_id }) => {
    const S = stateOf()
    if (!S) return noState()
    const r = (S.routines || []).find(x => x.id === routine_id)
    if (!r) throw fail('ENOENT', t('no_routine', { id: JSON.stringify(routine_id) }))
    return {
      id: r.id,
      name: r.name,
      emoji: r.emoji || null,
      policy: policyFor(null, r, 'reps', profileRule(S)),
      policy_name: policyName(policyFor(null, r, 'reps', profileRule(S))),
      exclude_from_progression: r.excludeFromProgression === true,
      unit: S.unit || 'kg',
      // Cardio speed stored in a routine is always canonical km/h.
      speed_unit: 'kmh',
      revision: getRevision(),
      exercises: (r.ex || []).map((cfg, i) => {
        const ex = exerciseOf(cfg.id, S)
        const mode = modeOf(cfg)
        return {
          position: i + 1,
          id: cfg.id,
          name: ex.n,
          body_part: ex.bp || null,
          mode,
          sets: cfg.sets || 1,
          ...repsView(cfg, mode),
          ...timeView(cfg, mode),
          weight: cfg.weight ?? undefined,
          increment: cfg.inc ?? undefined,
          deload_factor: cfg.deloadFactor ?? undefined,
          // The exercise's own rest (issue #10). Absent means it inherits the global rest
          // timer; a superset rests once, taking the longest its members ask for.
          rest_sec: cfg.restSec !== undefined && cfg.restSec > 0 ? cfg.restSec : undefined,
          policy: policyFor(cfg, r, mode, profileRule(S)),
          policy_override: cfg.prog || null,
          superset_group: cfg.sg || null,
          summary: exLine(cfg, S.unit || 'kg')
        }
      })
    }
  }
})

/** The instants muscle_balance counts from and up to: a date window, or a period ending today. */
function balanceWindow(dated: boolean, from: string | undefined, to: string | undefined, period: string | undefined) {
  // Whole local days: from midnight of the first up to the midnight after the last.
  const midnightDaysBack = (n: number) => startOfDay(addDays(today(), -n))
  const cutoff = dated
    ? from
      ? startOfDay(from)
      : Number.NEGATIVE_INFINITY
    : period === 'week'
      ? midnightDaysBack(6)
      : period === 'month'
        ? midnightDaysBack(29)
        : Number.NEGATIVE_INFINITY
  const until = dated ? startOfDay(addDays(to || today(), 1)) : Number.POSITIVE_INFINITY
  return { cutoff, until }
}

/** get_week_plan — what's scheduled each weekday + today, and the coach week when one is running. */
const DAY_NAMES = t('weekday_names')
export const getWeekPlan = defineTool({
  name: 'get_week_plan',
  description: t('tool_get_week_plan'),
  schema: {},
  handler: () => {
    const S = stateOf()
    if (!S) return noState()
    const isoToday = today()
    const todayWd = weekdayOf(isoToday)
    const routines = S.routines || []
    const nameOf = (id: string | undefined) => routines.find(x => x.id === id)?.name || null
    // A weekday holds a routine-id list (combine routines); older states hold one id.
    const week: Partial<Record<string, string[] | string>> = S.week ?? {}
    const weekdayIds = (d: Weekday): string[] =>
      ([] as string[]).concat(week[d] ?? []).filter(id => routines.some(x => x.id === id))
    const todayIds = effectiveRoutineIds(S, isoToday, isoToday)
    const view = queueView(S, isoToday)
    const open = new Set((daysOfLoop(S) ? comingDays(S, isoToday) : []).filter(d => d.kind === 'open').map(d => d.iso))
    // How a date's plan was decided — the same precedence as effectiveRoutineIds, named.
    const plannedBy = (iso: string, ids: string[]) => {
      const ov = S.dayPlan?.[iso]
      if (ov === 'rest') return 'rest_override'
      const pin = pinState(S, ov, isoToday, iso)
      if (pin === 'open') return 'pinned'
      if (!pin && ov && routines.some(x => x.id === ov)) return 'override'
      if (ids.length && queueNext(S, iso, isoToday) === ids[0]) return 'coach'
      if (ids.length) return 'weekday'
      // A loop has no weekdays: a day with nothing set is open, not a rest day.
      return open.has(iso) ? 'open' : 'rest'
    }
    const days = Array.from({ length: 7 }, (_, i) => {
      const iso = addDays(isoToday, i)
      const ids = effectiveRoutineIds(S, iso, isoToday)
      return {
        date: iso,
        weekday: weekdayOf(iso),
        weekday_name: DAY_NAMES[weekdayOf(iso)],
        routine_ids: ids,
        routine_names: ids.map(nameOf),
        planned_by: plannedBy(iso, ids)
      }
    })
    return {
      today: isoToday,
      today_routine_id: todayIds[0] ?? null,
      today_routine_name: todayIds.length ? nameOf(todayIds[0]) : null,
      today_routine_ids: todayIds,
      today_routine_names: todayIds.map(nameOf),
      coach_week: view
        ? {
            label: view.label,
            starts_on: view.startsOn,
            waiting: view.waiting,
            complete: view.complete,
            // state: done | next (today's session) | pinned (to `pinned_to`) | later
            sessions: view.items.map((i: { id: string; name: string; state: string; on?: string | null }) => ({
              routine_id: i.id,
              routine_name: i.name,
              state: i.state,
              pinned_to: i.on ?? null
            }))
          }
        : null,
      days,
      weekdays: ([0, 1, 2, 3, 4, 5, 6] as const).map(d => {
        const ids = weekdayIds(d)
        // Surface today's override only (not the whole dayPlan dict — usually empty, but might
        // have grown from repeated "move this day" actions).
        const overrideForToday = d === todayWd ? (S.dayPlan?.[isoToday] ?? null) : null
        return {
          weekday: d,
          weekday_name: DAY_NAMES[d],
          routine_ids: ids,
          routine_names: ids.map(nameOf),
          routine_id: ids[0] ?? null,
          routine_name: ids.length ? nameOf(ids[0]) : null,
          routine_emoji: ids.length ? routines.find(x => x.id === ids[0])?.emoji || null : null,
          override_for_today_or_null: overrideForToday
        }
      })
    }
  }
})

/** list_workouts — newest-first summary of recent sessions. */
export const listWorkouts = defineTool({
  name: 'list_workouts',
  description: t('tool_list_workouts'),
  schema: {
    from: isoDate().optional().describe(t('arg_from_workouts')),
    to: isoDate().optional().describe(t('arg_to')),
    limit: z.number().int().min(1).max(200).optional().describe(t('arg_workout_limit'))
  },
  handler: ({ from, to, limit }) => {
    const S = stateOf()
    if (!S) return noState()
    const lim = Math.min(Math.max(limit || 25, 1), 200)
    // `to` is documented as defaulting to today, and had no default at all. A row dated in the
    // future — another device with a wrong clock — was listed first as the most recent session.
    const hi = to || today()
    const all = (S.workouts || []).slice().sort((a, b) => (b.d || '').localeCompare(a.d || ''))
    const matching = all.filter(w => {
      if (from && w.d < from) return false
      if (w.d > hi) return false
      return true
    })
    const filtered = matching.slice(0, lim)
    return {
      unit: S.unit || 'kg',
      // total_count is all-time and predates the filter — kept as it is, since callers read it
      // that way. matching_count is how many are in the from/to range, and truncated says the
      // limit cut the list: without them "how many sessions did I do in March" was unanswerable,
      // because 25 rows and a total of 340 say nothing about the 40 in March.
      total_count: all.length,
      matching_count: matching.length,
      returned_count: filtered.length,
      truncated: filtered.length < matching.length,
      workouts: filtered.map(w => ({
        // The only thing that identifies a session uniquely. Two workouts on one day is
        // ordinary — a lifting session and an evening run — and without an id here the second
        // one cannot be asked about at all.
        id: w.id || null,
        date: w.d,
        routine_id: w.routineId || null,
        routine_name: w.name || null,
        exercise_count: (w.entries || []).length,
        sets_done: setsDone(w),
        sets_planned: setUnitsTotal(w.entries),
        sets_ratio: ratio(setsDone(w), setUnitsTotal(w.entries)),
        volume: workoutVolume(w),
        duration_ms: w.end && w.start ? w.end - w.start : null,
        duration: w.end && w.start ? friendlyDuration(w.end - w.start) : null,
        prs: (w.prs ?? []).length,
        ...madeEasier(w),
        bodyweight_at_workout: w.bw || null,
        // The gym (equipment profile) it was done at, since 1.4.4; null before, or with no gyms.
        gym: gymOf(w)
      }))
    }
  }
})

// Where a workout was done: the name of the gym (equipment profile) the app recorded (#808).
const gymOf = (w: ProfileWorkout | undefined) => {
  const gym = w?.gym
  return (gym && typeof gym === 'object' && String(gym.name || '').trim()) || null
}

// Done "Short on time", for this many minutes, or as an "Easy session": less on purpose, so not a miss or a loss.
const madeEasier = (w: ProfileWorkout) => ({
  ...(isShort(w) ? { short_on_time_minutes: w.short } : {}),
  ...(isEasy(w) ? { easy_session: true } : {})
})

/** get_workout — full entry/set breakdown for one date. */
export const getWorkout = defineTool({
  name: 'get_workout',
  description: t('tool_get_workout'),
  schema: {
    date: isoDate().optional().describe(t('arg_workout_date')),
    workout_id: z.string().min(1).optional().describe(t('arg_workout_id'))
  },
  handler: ({ date, workout_id }) => {
    const S = stateOf()
    if (!S) return noState()
    const workouts = S.workouts || []
    let w: ProfileWorkout | undefined
    if (workout_id) {
      w = workouts.find(x => x.id === workout_id)
      if (!w) throw fail('ENOENT', t('no_workout_id', { id: workout_id }))
    } else if (date) {
      const sameDay = workouts.filter(x => x.d === date)
      const first = sameDay[0]
      if (!first) throw fail('ENOENT', t('no_workout_date', { date }))
      // Answering with the first of two is how a question about the evening run gets the
      // morning's lifting numbers, stated with total confidence. Say there are two instead.
      if (sameDay.length > 1) {
        return {
          ambiguous: true,
          date,
          message: t('ambiguous_workouts', { count: sameDay.length, date }),
          workouts: sameDay.map(x => ({
            id: x.id || null,
            routine_name: x.name || null,
            sets_done: setsDone(x),
            volume: workoutVolume(x),
            duration: x.end && x.start ? friendlyDuration(x.end - x.start) : null
          }))
        }
      }
      w = first
    } else {
      throw fail('EINVAL', t('need_workout_selector'))
    }
    return {
      id: w.id || null,
      date: w.d,
      routine_id: w.routineId || null,
      routine_name: w.name || null,
      unit: S.unit || 'kg',
      bodyweight_at_workout: w.bw || null,
      gym: gymOf(w),
      ...madeEasier(w),
      volume: workoutVolume(w),
      sets_done: setsDone(w),
      sets_planned: setUnitsTotal(w.entries),
      duration: w.end && w.start ? friendlyDuration(w.end - w.start) : null,
      prs: (w.prs ?? []).map(id => {
        const ex = exerciseOf(id, S)
        return ex.missing ? id : ex.n
      }),
      entries: (w.entries || []).map(e => entryView(e, S))
    }
  }
})

// An imported history is years of days, and a model reads every one of them: the latest this many come at once.
const MAX_WEIGHT_DAYS = 120
const MAX_SCALE_DAYS = 400
/** The latest `max` of some days, oldest first, and how to go on when that is not all. */
function latestDays<T>(days: readonly T[], max: number, dateOf: (x: T) => string): { days: T[]; cut?: string } {
  const last = days.slice(-max)
  const first = last[0]
  if (last.length === days.length || first === undefined) return { days: last }
  return { days: last, cut: t('cut_days', { n: last.length, all: days.length, to: addDays(dateOf(first), -1) }) }
}

/** get_bodyweight — recent weigh-ins with the goal line. */
export const getBodyweight = defineTool({
  name: 'get_bodyweight',
  description: t('tool_get_bodyweight'),
  schema: {
    from: isoDate().optional().describe(t('arg_from_bodyweight')),
    to: isoDate().optional().describe(t('arg_to'))
  },
  handler: ({ from, to }) => {
    const S = stateOf()
    if (!S) return noState()
    const goal = S.targetW || null
    // Same documented default as list_workouts: a future-dated weigh-in is not "latest".
    const hi = to || today()
    const bw = (S.bodyweight ?? [])
      .filter(b => {
        if (from && b.d < from) return false
        if (b.d > hi) return false
        return true
      })
      .sort((a, b) => (a.d || '').localeCompare(b.d || ''))
    const latest = bw.length ? bw[bw.length - 1] : null
    const { days, cut } = latestDays(bw, MAX_WEIGHT_DAYS, b => b.d)
    return {
      unit: S.unit || 'kg',
      goal,
      daily_value: dailyModeOf(S),
      count: bw.length,
      latest: latest
        ? {
            date: latest.d,
            weight: latest.w,
            delta_vs_goal: goal != null ? Math.round((Number(latest.w) - goal) * 10) / 10 : null
          }
        : null,
      ...(cut ? { cut } : {}),
      entries: days.map(b => ({
        date: b.d,
        weight: b.w,
        delta_vs_goal: goal != null ? Math.round((Number(b.w) - goal) * 10) / 10 : null,
        readings: readingsOf(b).map(r => ({ time: r.at || null, weight: r.w, ...(r.src ? { source: r.src } : {}) }))
      }))
    }
  }
})

/** get_measurements — the body measurements (#1205), with each field's difference over the window. */
// What a custom field's stored value is in: storage is canonical (lib/measurements.ts), so a field
// shown in inches or pounds is still cm or kg here, and a field without a unit has none.
const customUnitOf = (u: string | undefined) =>
  u === '%' ? '%' : u === 'kg' || u === 'lb' ? 'kg' : u === 'none' ? null : 'cm'
const FIELD_LABEL = new Map(MEASUREMENT_FIELDS.map(f => [f.key, f.label]))
type MeasurementRow = NonNullable<ReturnType<typeof normalizeMeasurementsState>['measurements']>[number]
type CustomField = NonNullable<ReturnType<typeof normalizeMeasurementsState>['customMeasurements']>[number]

/** One day's readings of the fields asked for, noting each field's unit and label. */
function dayReadings(
  e: MeasurementRow,
  {
    defs,
    wanted,
    units,
    labels
  }: {
    defs: Map<string, CustomField>
    wanted: (key: string, label: string | undefined) => boolean
    units: Record<string, string | null>
    labels: Record<string, string | undefined>
  }
): Record<string, number> {
  const values: Record<string, number> = {}
  for (const k of MEASUREMENT_KEYS) {
    if (e[k] == null || !wanted(k, FIELD_LABEL.get(k))) continue
    values[k] = e[k] as number
    units[k] = builtinUnit(k) || 'cm'
    labels[k] = FIELD_LABEL.get(k)
  }
  for (const o of e.other || []) {
    // Keyed apart from the built-ins, so a custom "waist" never reads as the waist.
    const key = `other:${o.id}`
    const def = defs.get(o.id)
    const name = def?.name || o.name || 'Other'
    if (o.value == null || !wanted(key, name)) continue
    const fieldUnit = def?.unit || o.unit
    // A reading of another kind than its field now is (a length under a field made a
    // percentage) cannot be put on one line with the others.
    if (!sameMeasurementKind(o.unit || fieldUnit, fieldUnit)) continue
    values[key] = o.value
    units[key] = customUnitOf(fieldUnit)
    labels[key] = name
  }
  return values
}

/** Whether a field's readings on two days differ by more than the measuring error, and what that error is; null where nobody
    knows it (core/measure-error.ts). */
interface Judged {
  beyond_error?: boolean | null
  error?: { smallest_change: number; from: 'own repeats' | 'general figure' | 'own weigh-ins' }
}
type Judge = (key: string, from: string, to: string) => Judged

/** Each field's difference from its first reading to its last, when it has two. */
function changesOf(entries: { date: string; values: Record<string, number> }[], keys: string[], judge: Judge) {
  const change: Record<
    string,
    {
      from: { date: string; value: number | undefined }
      to: { date: string; value: number | undefined }
      delta: number
    } & Judged
  > = {}
  for (const k of keys) {
    const pts = entries.filter(e => k in e.values)
    if (pts.length < 2) continue
    const first = pts[0],
      last = pts[pts.length - 1]
    if (!first || !last) continue
    change[k] = {
      from: { date: first.date, value: first.values[k] },
      to: { date: last.date, value: last.values[k] },
      delta: Math.round((Number(last.values[k]) - Number(first.values[k])) * 10) / 10,
      ...judge(k, first.date, last.date)
    }
  }
  return change
}
const SCALE_LABEL: Record<BodyKind, string> = {
  fat: 'Body fat',
  lean: 'Lean mass',
  bone: 'Bone mass',
  water: 'Body water',
  bmr: 'Basal metabolic rate',
  muscle: 'Muscle',
  visceral: 'Visceral fat',
  ohm: 'Resistance'
}
const noneNote = (isAny: boolean): { note?: string } => (isAny ? {} : { note: t('no_measurements') })
interface ScaleSection {
  units?: Record<string, string | null>
  labels?: Record<string, string>
  change?: ReturnType<typeof changesOf>
  other_source?: Record<string, { days: number; from: string; to: string }>
  columns?: string
  rows?: string[]
  cut?: string
  note?: string
}
/** Each scale value's change over the days shown, trend against trend (core/scale-course.ts). */
function scaleChanges(courses: Courses, kinds: readonly BodyKind[], from: string, to: string) {
  const round2 = (n: number) => Math.round(n * 100) / 100
  return Object.fromEntries(
    kinds.flatMap(k => {
      const c = changeSince(courses[k], k, from, to)
      if (!c) return []
      const change = {
        from: { date: c.from.d, value: round2(c.from.trend) },
        to: { date: c.to.d, value: round2(c.to.trend) },
        delta: round2(c.delta),
        beyond_error: c.beyond,
        ...(c.beyond === null ? {} : { error: { smallest_change: round2(c.limit), from: 'own weigh-ins' as const } })
      }
      return [[k, change]]
    })
  )
}
/** The days whose values came from another source than the latest one, so by another formula. */
function otherSource(courses: Courses, kinds: readonly BodyKind[], from: string, to: string) {
  return Object.fromEntries(
    kinds.flatMap(k => {
      const course = (courses[k] ?? []).filter(p => p.d >= from && p.d <= to)
      const others = course.filter(p => p.ours !== course.at(-1)?.ours)
      const [first, last] = [others[0], others.at(-1)]
      return first && last ? [[k, { days: others.length, from: first.d, to: last.d }]] : []
    })
  )
}
/** What a scale measured with the weigh-ins, a line a day; nothing when none of it was asked for or there is none. */
function scaleSection(
  S: ProfileState,
  from: string | undefined,
  to: string,
  wanted: (k: string, l: string) => boolean
): { scale?: ScaleSection } {
  const kinds = BODY_KINDS.filter(k => wanted(k, SCALE_LABEL[k]))
  const all = bodyDaysOf(S).filter(
    x => (!from || x.d >= from) && x.d <= to && kinds.some(k => x.values[k] !== undefined)
  )
  // A weigh-in's own values are there only for a token that may see the weigh-ins.
  const note: { note?: string } = kinds.length && !S.bodyweight ? { note: t('scale_needs_bodyweight') } : {}
  if (!all.length) return note.note ? { scale: note } : {}
  const { days, cut } = latestDays(all, MAX_SCALE_DAYS, x => x.d)
  const here = kinds.filter(k => days.some(x => x.values[k] !== undefined))
  const [first, last] = [days[0]?.d ?? to, days.at(-1)?.d ?? to]
  const courses = scaleCourses(S, here)
  const others = otherSource(courses, here, first, last)
  const scale = {
    units: Object.fromEntries(here.map(k => [k, BODY_VALUES[k].unit || null])),
    labels: Object.fromEntries(here.map(k => [k, SCALE_LABEL[k]])),
    change: scaleChanges(courses, here, first, last),
    ...(Object.keys(others).length ? { other_source: others } : {}),
    columns: ['day', ...here].join(','),
    rows: days.map(x => [x.d, ...here.map(k => x.values[k] ?? '')].join(',')),
    ...(cut ? { cut } : {}),
    ...note
  }
  return { scale }
}
export const getMeasurements = defineTool({
  name: 'get_measurements',
  description: t('tool_get_measurements', { keys: MEASUREMENT_KEYS.join(', ') }),
  schema: {
    from: isoDate().optional().describe(t('arg_from_bodyweight')),
    to: isoDate().optional().describe(t('arg_to')),
    fields: z.array(z.string().min(1).max(80)).max(60).optional().describe(t('arg_measurement_fields'))
  },
  handler: ({ from, to, fields }) => {
    if (from && to && from > to) throw fail('EINVAL', t('from_after_to', { from, to }))
    const S = stateOf()
    if (!S) return noState()
    const hi = to || today()
    // The pass the screen runs first: rows completed, readings checked and rounded, and two rows
    // for one date folded into one, so a backup's duplicate day is not read as a change.
    const state = normalizeMeasurementsState({
      customMeasurements: S.customMeasurements,
      measurementEnabled: S.measurementEnabled,
      measurements: S.measurements,
      // The single tries behind the values, which say how steady somebody's hand is.
      measureRounds: S.measureRounds
    })
    const judge: Judge = (key, a, b) => {
      const c = changeBetween(state, key, a, b)
      if (!c) return { beyond_error: null }
      return {
        beyond_error: c.beyond,
        error: { smallest_change: c.limit, from: c.own ? 'own repeats' : 'general figure' }
      }
    }
    const defs = new Map((state.customMeasurements ?? []).map(c => [c.id, c]))
    const want = fields?.length ? new Set(fields.map(f => f.trim().toLowerCase())) : null
    const wanted = (key: string, label: string | undefined) =>
      !want || want.has(key.toLowerCase()) || (!!label && want.has(label.toLowerCase()))
    const units: Record<string, string | null> = {},
      labels: Record<string, string | undefined> = {}
    const entries: { date: string; values: Record<string, number>; note?: string }[] = []
    for (const e of state.measurements ?? []) {
      if ((from && e.d < from) || e.d > hi) continue
      const values = dayReadings(e, { defs, wanted, units, labels })
      if (Object.keys(values).length) entries.push({ date: e.d, values, ...(e.note ? { note: e.note } : {}) })
    }
    const keys = [...new Set(entries.flatMap(e => Object.keys(e.values)))]
    const change = changesOf(entries, keys, judge)
    const last = entries[entries.length - 1] ?? null
    const scale = scaleSection(S, from, hi, wanted)
    return {
      count: entries.length,
      fields: keys,
      units: Object.fromEntries(keys.map(k => [k, units[k]])),
      labels: Object.fromEntries(keys.map(k => [k, labels[k]])),
      latest: last ? { date: last.date, values: last.values } : null,
      change,
      entries,
      ...scale,
      ...noneNote(entries.length > 0 || !!scale.scale?.rows)
    }
  }
})

/** estimate_1rm — best-ever 1RM for one exercise or a PR table across all reps-mode exercises. */
export const estimate1rm = defineTool({
  name: 'estimate_1rm',
  description: t('tool_estimate_1rm', { cap: REP_CAP }),
  schema: {
    // .min(1): an empty string is falsy, so it used to fall through to "no exercise_id given" and
    // answer a question about one exercise with the whole PR table.
    exercise_id: z.string().min(1).optional().describe(t('arg_estimate_exercise')),
    formula: z
      .enum(['epley', 'brzycki', 'lombardi'])
      .optional()
      .describe(t('arg_formula', { formula: DEFAULT_FORMULA }))
  },
  handler: ({ exercise_id, formula }) => {
    const S = stateOf()
    if (!S) return noState()
    const f = formula || DEFAULT_FORMULA
    if (exercise_id) {
      const ex = exerciseOf(exercise_id, S)
      const best = best1RM(S, exercise_id, f) as BestSet | null
      const series = e1rmSeries(S, exercise_id, f)
      // A null best has two very different causes: never trained, or trained only above the
      // rep cap. Without saying which, an exercise logged for years at 15 reps reads as "no
      // records for calf raise" — a confident statement about the opposite of the truth.
      const trainedAtAll = (S.workouts || []).some(w =>
        (w.entries || []).some(e => e.id === exercise_id && (e.sets || []).some(s => s.done))
      )
      // exOr's miss is a placeholder named "Unknown exercise", not null. A typo'd or made-up id
      // therefore came back as "No completed sets logged for this exercise" — a statement about
      // the athlete's training, when the truth is that no such exercise exists. A deleted custom
      // is unknown to the catalogue too, but it has logged sets, so it keeps the real answer.
      const unknown = !!ex.missing && !trainedAtAll
      // w/r (not weight/reps) matches pr_table and entry-view — every set in the API surface uses the same couple.
      return {
        exercise: { id: exercise_id, name: ex.n, body_part: ex.bp || null, ...(unknown ? { unknown: true } : {}) },
        formula: f,
        formula_note: t('estimate_note', { formula: f, cap: REP_CAP }),
        best: best ? { est: best.est, w: best.w, r: best.r, date: best.d } : null,
        no_estimate_reason: best
          ? null
          : trainedAtAll
            ? t('no_qualifying_sets', { cap: REP_CAP })
            : unknown
              ? t('unknown_exercise', { id: JSON.stringify(exercise_id) })
              : t('no_completed_sets'),
        trend: series.map(p => ({ date: p.d, est: p.y, w: p.w, r: p.r }))
      }
    }
    return {
      formula: f,
      formula_note: t('estimate_note', { formula: f, cap: REP_CAP }),
      pr_table: prTable(S, f)
    }
  }
})

/** muscle_balance — training distribution per muscle over a period (week/month/all). */
export const muscleBalance = defineTool({
  name: 'muscle_balance',
  description: t('tool_muscle_balance'),
  schema: {
    period: z.enum(['week', 'month', 'all']).optional().describe(t('arg_period')),
    from: isoDate().optional().describe(t('arg_from_balance')),
    to: isoDate().optional().describe(t('arg_to_balance'))
  },
  handler: ({ period, from, to }) => {
    // A window of dates (#1099) or a period ending today, one of the two.
    const dated = from != null || to != null
    const invalid = (key: string): never => {
      throw fail('EINVAL', t(key, { from, to }))
    }
    if (dated && period) invalid('balance_period_or_dates')
    if (!dated && !period) invalid('balance_needs_window')
    if (from && to && from > to) invalid('from_after_to')
    const S = stateOf()
    if (!S) return noState()
    // Whole local days, counting today: a week is the 7 dates ending today, a month the 30. The
    // cutoff used to be an instant 7 x 24h back, which for the workouts that carry no clock — an
    // import, a hand-added session; they fall back to their date at local noon — pulled in an
    // EIGHTH calendar date, the one 7 days ago. "Last 7 days" listing 8 of them.
    const { cutoff, until } = balanceWindow(dated, from, to, period)
    const workouts = (S.workouts || []).filter(w => {
      const at = workoutAt(w)
      return at >= cutoff && at < until
    })
    // loadOf() resolves each entry through EXIDX, which holds the catalogue only, so a
    // custom exercise's sets score zero here. Attaching the custom itself lets loadOf's own
    // `historical` branch resolve it. Only a *found* custom: exOr's miss placeholder carries
    // no muscle metadata and no muscleSnapshot, so attaching that would displace the entry
    // and silently zero a *deleted* custom, whose snapshot loadOf reads off the entry
    // (muscles.ts:245 → metadataOf, snapshot written at sheets/CustomExerciseSheet.tsx deleteCustomEx).
    const load: Record<string, number | undefined> = loadOfWorkouts(
      workouts.map(w => ({
        ...w,
        entries: (w.entries || []).map(e => {
          const c = e.exercise ? null : customOf(e.id, S)
          return c ? { ...e, exercise: c } : e
        })
      }))
    )
    const { worked, missed } = rankOf(load)
    const levels: Record<string, unknown> = levelsOf(load)
    return {
      ...(dated ? { from: from || null, to: to || today() } : { period }),
      // Local, like every other date this API reports (get_week_plan.today, every workout date).
      // toISOString() reads UTC, so late in the evening west of Greenwich the reported cutoff was
      // the day AFTER the one the filter used, and east of Greenwich the day before.
      cutoff_iso: cutoff === Number.NEGATIVE_INFINITY ? null : dayOf(cutoff),
      workouts_in_period: workouts.length,
      worked: worked.map(slug => ({
        slug,
        name: muscleName(slug),
        level: levels[slug],
        effective_sets: Math.round((load[slug] || 0) * 10) / 10
      })),
      neglected: missed.map(slug => ({ slug, name: muscleName(slug) })),
      muscle_order_head_to_toe: muscleOrder()
    }
  }
})

/* ---------- preview_session ---------- */

// Where a number on the session screen actually came from. A routine's own weight is the LAST
// fallback, not the first: buildSets() takes the weight of this routine's last session of the
// exercise (any routine's, when this one never trained it), then the confirmed working weight,
// and applyPrescription() then overwrites it with whatever the progression policy decided. The
// reps are the routine's own unless the profile starts planned sessions from the last session
// (startFrom 'last'), or a policy that moves reps moved them. Reporting the winner is the whole
// point of this tool — "the plan says 60" is not an answer to "what will the app show me".
function sourceOf(
  S: ProfileState,
  cfg: Slot,
  plan: Plan | null | undefined,
  field: 'weight' | 'reps',
  routine: ProfileRoutine | null | undefined
) {
  // Progression off (or a deload routine): the session is built from the routine's own target,
  // exactly as session-start.ts does with useTarget — history and the confirmed weight are ignored.
  // Except progression off under "start from your last session" (#217): there both the weight and
  // the reps are last time's, when there is a last time. A deload routine keeps its own numbers.
  if (!plan) return 'routine_plan'
  // A running programme's %1RM set the weight (lib/programmes.ts); its reps are the routine's.
  const fixed = fixedSource(S, cfg, plan, field, routine)
  if (fixed) return fixed
  // A first session decides nothing, unless it carries per-set rows (steady, triple, ladder):
  // applyPrescription writes those, so the reps are the policy's.
  const decided = (plan.kind !== 'first' || Array.isArray(plan.rowReps)) && plan[field] != null
  // A policy that settles on the routine's own reps or hold — a restart after the plan was
  // edited, a bodyweight hold at the plan's count — is the plan speaking, not an override.
  if (decided) return field !== 'weight' && plan[field] === cfg[field] ? 'routine_plan' : 'progression'
  return undecidedSource(S, cfg, field, routine)
}

/** Where a running programme's or a switched-off progression's target comes from, or null. */
function fixedSource(
  S: ProfileState,
  cfg: Slot,
  plan: Plan,
  field: 'weight' | 'reps',
  routine: ProfileRoutine | null | undefined
) {
  if (plan.kind === 'programme') {
    if (field === 'weight' && plan.prog?.pct != null && plan.weight != null) return 'programme'
    if (field === 'reps') return 'routine_plan'
  }
  if (plan.kind === 'off') {
    const fromLast = startsFromLast(S) && routine?.excludeFromProgression !== true
    return fromLast && lastEntryFor(S, cfg.id, routine?.id) ? 'last_session' : 'routine_plan'
  }
  return null
}

/** Where a target comes from when the progression decided nothing: last time, or what was set. */
function undecidedSource(
  S: ProfileState,
  cfg: Slot,
  field: 'weight' | 'reps',
  routine: ProfileRoutine | null | undefined
) {
  const last = lastEntryFor(S, cfg.id, routine?.id)
  if (field === 'reps') return startsFromLast(S) && last ? 'last_session' : 'routine_plan'
  if (last) return 'last_session'
  const conf = S.exWeights?.[cfg.id]
  return conf?.w !== undefined && conf.w > 0 ? 'confirmed_weight' : 'routine_plan'
}

const SOURCE_TEXT = Object.fromEntries(
  ['programme', 'progression', 'confirmed_weight', 'last_session', 'routine_plan'].map(key => [key, t(`source_${key}`)])
)

type OpeningRow = ReturnType<typeof buildSessionEntries>[number]['sets'][number]

/** What the routine stores for an exercise. */
const plannedView = (cfg: Slot, mode: string, unit: string) => ({
  sets: cfg.sets || 1,
  reps: mode === 'reps' ? cfg.reps || 0 : undefined,
  sec: mode === 'time' ? cfg.sec || 0 : undefined,
  min: mode === 'cardio' ? cfg.min || 0 : undefined,
  weight: cfg.weight ?? undefined,
  summary: exLine(cfg, unit)
})

/** What the progression decided for this session, and why. */
const prescriptionView = (plan: Plan) => ({
  kind: plan.kind,
  weight: plan.weight ?? undefined,
  reps: plan.reps ?? undefined,
  sets: plan.sets ?? undefined,
  // Triple progression aims each set on its own ("12, 12, 12, 9"); `reps` is the first set's.
  row_reps: Array.isArray(plan.rowReps) ? plan.rowReps : undefined,
  sec: plan.sec ?? undefined,
  why: plan.why ? fmt(plan.why[0], plan.why.slice(1)) : null,
  // This week's target of a running programme, when it speaks to this exercise.
  programme: plan.prog
    ? {
        week: plan.prog.week,
        weeks: plan.prog.weeks,
        pct_1rm: plan.prog.pct,
        target_rpe: plan.prog.rpe,
        deload: plan.prog.deload === true
      }
    : undefined
})

const openingSet = (s: OpeningRow, cfg: Slot) => ({
  phase: isWarmupRow(s) ? 'warmup' : 'work',
  type: s.type || 'straight',
  ...(isFailureSet(s) ? { failure: true } : {}),
  label: setLabel(cfg.id, { ...s, done: undefined }, { ...cfg, id: cfg.id }),
  w: Number(s.w) || 0,
  r: Number(s.r) || 0,
  sec: Number(s.sec) || 0,
  min: Number(s.min) || 0,
  speed: Number(s.speed) || 0
})

/** The headline: did editing the routine change anything the user will see? Tracked per
    dimension — a bodyweight exercise whose weight is 0 either way still counts when the rep target
    moved, and saying which one moved saves the caller diffing it themselves. */
function changedFromPlan(cfg: Slot, mode: string, first: OpeningRow | undefined): string[] {
  if (mode === 'reps') return repsChanged(cfg, first)
  if (mode === 'time') return (cfg.sec || 0) > 0 && (first?.sec || 0) !== cfg.sec ? ['sec'] : []
  if (mode === 'cardio') return (cfg.min || 0) > 0 && (first?.min || 0) !== cfg.min ? ['min'] : []
  return []
}

function repsChanged(cfg: Slot, first: OpeningRow | undefined): string[] {
  const openW = first?.w || 0
  const openR = first?.r || 0
  return [
    ...(cfg.weight != null && openW !== cfg.weight ? ['weight'] : []),
    ...((cfg.reps || 0) > 0 && openR !== cfg.reps ? ['reps'] : [])
  ]
}

/** preview_session — what starting this routine will actually put on screen. */
export const previewSession = defineTool({
  name: 'preview_session',
  description: t('tool_preview_session'),
  schema: {
    routine_id: z.string().min(1).optional().describe(t('arg_preview_routine')),
    date: isoDate().optional().describe(t('arg_preview_date'))
  },
  handler: ({ routine_id, date }) => {
    const S = stateOf()
    if (!S) return noState()
    const iso = date || today()

    let r: ProfileRoutine | undefined
    if (routine_id) {
      r = (S.routines || []).find(x => x.id === routine_id)
      if (!r) throw fail('ENOENT', t('no_routine', { id: JSON.stringify(routine_id) }))
    } else {
      r = effectiveRoutine(S, iso) as ProfileRoutine | undefined
      if (!r)
        return {
          date: iso,
          routine_id: null,
          routine_name: null,
          rest_day: true,
          note: t('no_routine_scheduled'),
          exercises: []
        }
    }

    const unit = S.unit || 'kg'
    // The same builder the app starts a session with (sheets/StartWorkout.tsx beginWorkout → session-start.ts):
    // prescription, step, progression-off targets, deload routines and warm-up ramps all come from
    // there, so the preview cannot drift from what the screen shows.
    const routine = r
    const built = withCustomsIndexed(S, () => buildSessionEntries(S, routine))
    const exercises = (r.ex || []).map((cfg, i) => {
      const ex = exerciseOf(cfg.id, S)
      const mode = modeOf({ ...cfg, id: cfg.id })
      const { plan, sets: rows } = built[i]!
      const changed = changedFromPlan(
        cfg,
        mode,
        rows.find(s => !isWarmupRow(s))
      )
      const wSrc = sourceOf(S, cfg, plan, 'weight', r)
      const rSrc = sourceOf(S, cfg, plan, 'reps', r)
      return {
        position: i + 1,
        id: cfg.id,
        name: ex.n,
        mode,
        policy: plan.policy,
        policy_name: policyName(plan.policy),
        planned: plannedView(cfg, mode, unit),
        prescription: prescriptionView(plan),
        opening_sets: rows.map(s => openingSet(s, cfg)),
        weight_source: wSrc,
        weight_source_text: SOURCE_TEXT[wSrc],
        reps_source: mode === 'reps' ? rSrc : undefined,
        reps_source_text: mode === 'reps' ? SOURCE_TEXT[rSrc] : undefined,
        changed,
        differs_from_plan: changed.length > 0
      }
    })

    const differing = exercises.filter(e => e.differs_from_plan)
    return {
      date: iso,
      routine_id: r.id,
      routine_name: r.name,
      unit,
      // The profile's "Planned sessions start from" setting: 'plan' opens at the routine's own
      // reps, 'last_session' carries them over from the last time.
      starts_from: startsFromLast(S) ? 'last_session' : 'plan',
      policy: policyFor(null, r, 'reps', profileRule(S)),
      policy_name: policyName(policyFor(null, r, 'reps', profileRule(S))),
      exercises,
      // Surfaced separately so a coach reading this cannot miss it: these are the exercises
      // where what the routine stores and what the athlete will see are two different numbers.
      overridden_count: differing.length,
      overridden: differing.map(e => ({
        name: e.name,
        planned_weight: e.planned.weight,
        opening_weight: e.opening_sets.filter(s => s.phase === 'work')[0]?.w ?? null,
        planned_reps: e.planned.reps,
        opening_reps: e.opening_sets.filter(s => s.phase === 'work')[0]?.r ?? null,
        planned_sec: e.planned.sec,
        opening_sec: e.opening_sets.filter(s => s.phase === 'work')[0]?.sec ?? null,
        planned_min: e.planned.min,
        opening_min: e.opening_sets.filter(s => s.phase === 'work')[0]?.min ?? null,
        changed: e.changed,
        reason: e.prescription.why || e.weight_source_text
      }))
    }
  }
})

/* ---------- registration list ---------- */

/* ---------- get_programme ---------- */

/** get_programme — the programmes saved, and where the running one stands (#159). */
export const getProgramme = defineTool({
  name: 'get_programme',
  description:
    "Show the user's programmes: routines run as a block of 1 to 16 calendar weeks, each week with optional targets (a %1RM per exercise, an RPE per exercise or for the whole week, a deload week). `running` is the one in progress, or null: its current week (1-based) of how many, whether it is paused or done, and this week's targets. While one runs, its schedule IS the user's weekday plan or rotation (get_week_plan shows it), and preview_session already opens sessions at its targets. `programmes` lists every saved one with its schedule and weeks. Targets are keyed by exercise id, or by \"routineId:exerciseId\" for one routine only.",
  schema: {},
  handler: () => {
    const S = stateOf()
    if (!S) return noState()
    const nameOf = (id: string) => (S.routines || []).find(r => r.id === id)?.name || null
    const weekOut = (w: ProgrammeWeek) => ({
      deload: w.deload === true,
      rpe: w.rpe ?? null,
      targets: Object.entries(w.t ?? {}).map(([key, v]) => {
        const i = key.indexOf(':')
        const exId = i < 0 ? key : key.slice(i + 1)
        return {
          exercise_id: exId,
          exercise_name: exerciseOf(exId, S).n,
          routine_id: i < 0 ? null : key.slice(0, i),
          pct_1rm: v.pct ?? null,
          rpe: v.rpe ?? null
        }
      })
    })
    const st = programmeStatus(S, today())
    return {
      today: today(),
      running: st
        ? {
            id: st.programme.id,
            name: st.programme.name,
            week: st.week,
            weeks: st.weeks,
            paused: st.paused,
            done: st.done,
            round: st.cycle,
            started_on: st.run.startedOn,
            extra_pct_1rm: Number(st.run.bump) || 0,
            this_week: st.current ? weekOut(st.current) : null
          }
        : null,
      programmes: (programmesOf(S) as Programme[]).map(p => ({
        id: p.id,
        name: p.name,
        weeks: p.weeks.length,
        schedule: p.sequence
          ? { kind: 'rotation', sequence: p.sequence.map(id => (id === 'rest' ? 'rest' : nameOf(id))) }
          : {
              kind: 'weekdays',
              days: Object.fromEntries(
                Object.entries(p.days ?? {}).map(([d, ids]) => [DAY_NAMES[Number(d)], ids.map(nameOf).filter(Boolean)])
              )
            },
        routine_ids: programmeRoutineIds(S, p),
        week_targets: p.weeks.map(weekOut)
      }))
    }
  }
})

/* ---------- search_exercises ---------- */

const BODY_PARTS = [
  'back',
  'cardio',
  'chest',
  'lower arms',
  'lower legs',
  'neck',
  'shoulders',
  'upper arms',
  'upper legs',
  'waist'
]
/** search_exercises — the exercise library (thousands built in, plus the user's own), with ids. */
export const searchExercises = defineTool({
  name: 'search_exercises',
  description: [
    'Search ForkLift\'s exercise library (the built-in catalogue plus the user\'s own exercises) by name, muscle or equipment, e.g. "romanian deadlift", "rear delt dumbbell", "pull-up bar".',
    'Returns ids with name, body part, target muscle, equipment and category, best match first.',
    'Use it before create_routine, update_routine or log_workout whenever a name could mean several exercises (there are many curls and presses): pass the id you picked as `exercise`, and the save cannot land on the wrong one.',
    'Filter with body_part, equipment (as the results spell it: "barbell", "dumbbell", "body weight", "cable", "leverage machine", "band"...) or category to build a plan from what the user owns.',
    'Exercises the user hid in the app (ones they will never do) are left out unless include_hidden is true: do not put a hidden one in a new plan unless the user asks for it by name.'
  ].join(' '),
  schema: {
    query: z.string().max(80).optional().describe('Words to look for. Omit to list by the filters alone.'),
    body_part: z.enum(BODY_PARTS).optional().describe('Only exercises for this body part.'),
    equipment: z.string().max(40).optional().describe('Only exercises with this equipment, e.g. "dumbbell".'),
    category: z.enum(CATEGORIES).optional().describe('Only exercises of this kind.'),
    limit: z.number().int().min(1).max(50).optional().describe('How many to return, 15 by default.'),
    include_hidden: z
      .boolean()
      .optional()
      .describe('Also return exercises the user hid in the app, marked hidden: true. False by default.')
  },
  handler: p => {
    const S: Partial<ProfileState> = stateOf() ?? {}
    const eq = (p.equipment || '').toLowerCase().trim()
    const scored: [number, Ex][] = []
    const hidden = hiddenIds(S)
    let hiddenMatches = 0
    for (const ex of allExercises(S)) {
      if (!ex?.id || !ex.n || !fitsFilters(ex, p, eq)) continue
      const score = p.query ? searchScore(ex, p.query) : 1
      if (score <= 0) continue
      if (hidden.has(ex.id) && !p.include_hidden) hiddenMatches++
      else scored.push([score, ex])
    }
    scored.sort((a, b) => b[0] - a[0] || a[1].n.localeCompare(b[1].n))
    const limit = p.limit || 15
    return {
      total: scored.length,
      exercises: scored.slice(0, limit).map(([, ex]) => exerciseHit(ex, S, hidden)),
      ...(scored.length > limit ? { more: `${scored.length - limit} more: narrow the query or add a filter` } : {}),
      ...(hiddenMatches
        ? { hidden_matches: `${hiddenMatches} hidden by the user; include_hidden: true lists them` }
        : {})
    }
  }
})

/** Whether an exercise is of the body part, equipment and category asked for. */
function fitsFilters(
  ex: Ex,
  p: { body_part?: string | undefined; category?: string | undefined },
  eq: string
): boolean {
  if (p.body_part && ex.bp !== p.body_part) return false
  if (
    eq &&
    !textOf(ex.eq || '')
      .toLowerCase()
      .includes(eq)
  )
    return false
  return !(p.category && (ex.cat || 'strength') !== p.category)
}

const exerciseHit = (ex: Ex, S: Partial<ProfileState>, hidden: Set<string>) => ({
  id: ex.id,
  name: ex.n,
  body_part: ex.bp || null,
  target: ex.tg || null,
  equipment: ex.eq || null,
  category: ex.cat || 'strength',
  ...(ex.hd ? { mode: 'time' } : ex.bp === 'cardio' ? { mode: 'cardio' } : {}),
  ...((S.customEx ?? []).some(c => c && c.id === ex.id) ? { own: true } : {}),
  ...(hidden.has(ex.id) ? { hidden: true } : {})
})

export const TOOLS = [
  listRoutines,
  getRoutine,
  previewSession,
  getWeekPlan,
  listWorkouts,
  getWorkout,
  getBodyweight,
  getMeasurements,
  estimate1rm,
  muscleBalance,
  getProgramme,
  searchExercises
]

function noState() {
  return {
    error: t('no_state'),
    unit: 'kg'
  }
}
