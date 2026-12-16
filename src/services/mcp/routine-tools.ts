/* The plan's write tools: create_routine, update_routine and delete_routine (#960, #310). They save
   through the ForkLift api like log_workout (api-client.ts), with a scoped token
   that holds Plans at "Change directly". The rules are src/packages/core/routine-write.ts.

   The revision contract (#310): list_routines and get_routine say the profile's `revision`. An edit
   given `expected_revision` and a delete (which always needs one, and confirm: true) are written over
   exactly that revision or not at all: when the profile moved, the answer is a conflict to read again
   and put to the user, never a retry against data the user did not see. A new routine, or an edit
   without expected_revision, is built again on the current document after a conflict, like a
   logged workout. */
import crypto from 'node:crypto'
import { z } from 'zod'
import { defineTool } from './tool.ts'
import { getRoutine, type ProfileState } from './tools.ts'
import { localUid, invalidate, withProfile, currentProfile } from './state.ts'
import { apiConfig, apiCall, callName, McpError, type CallAnswer, type FetchImpl } from './api-client.ts'
import { savesOf, WRITE_LIMIT } from './write-tools.ts'
import { stdioConfig, type StdioConfig } from './config.ts'
import {
  createRoutine,
  updateRoutine,
  removeRoutine,
  routineWeekdays,
  ROUTINE_LIMITS,
  WEEKDAYS,
  POLICY_INPUTS
} from '@forklift/core/routine-write'
import { POLICIES_FOR } from '@forklift/core/progression'
import { MAX_BACKOFF_SETS, RPE_TARGET_MAX } from '@forklift/core/effort-target'

const MAX_ATTEMPTS = 3
const fail = (code: string, message: string) => new McpError(code, message)

/** What a change to the plan did (lib/routine-write.ts), with the operator log line. */
interface Done {
  problems?: undefined
  /** For the operator's log line. */
  what: string
  routine: { id: string; name: string }
  /** A deleted routine's dates that are no longer planned. */
  dropped?: Record<string, unknown>
}
type Outcome = Done | { problems: unknown[] }
interface PlanWrite {
  change: (S: ProfileState) => Outcome
  exact?: number | null
  dryRun?: boolean
  env: StdioConfig
  fetchImpl?: FetchImpl | undefined
  view: (S: ProfileState, out: Done) => object
}

/**
 * Reads the profile, applies `change(S)` (→ { problems } | { result }), and writes it back.
 * `exact`: a revision the write must land on, no retry. → the tool's answer.
 */
async function writePlan({ change, exact = null, dryRun = false, env, fetchImpl, view }: PlanWrite) {
  const cfg = apiConfig(env)
  const opts = fetchImpl ? { fetchImpl } : {}
  const now = Date.now()
  const saves = savesOf(crypto.createHash('sha256').update(cfg.token).digest('hex'), now)
  if (!dryRun && saves.length >= WRITE_LIMIT)
    throw fail(
      'ERATE',
      `already ${WRITE_LIMIT} saves in the last hour, the most this takes in one go; nothing was saved`
    )
  const me = await apiCall(cfg, 'me', opts)
  const uid = me.status === 200 ? me.body?.user?.id : undefined
  if (typeof uid !== 'string' || !uid)
    throw fail(
      'EAPI',
      `the ForkLift server did not say which profile the token belongs to (${callName('me')}); nothing was saved`
    )
  const local = localUid()
  if (local && local !== uid) {
    console.error(`[forklift-mcp] the token is for profile ${uid}, this request reads ${local}`)
    throw fail(
      'EPROFILE',
      "the token belongs to another profile than the one this request reads: nothing was saved (the ids are on the server's stderr)"
    )
  }
  let got: CallAnswer<'data'> = await apiCall(cfg, 'data', opts)
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const doc = got.body?.state
    if (!doc || typeof doc !== 'object')
      throw fail(
        'ENOSTATE',
        'this profile has no synced data on the server yet: open ForkLift and sign in on a device once, then try again'
      )
    const rev = got.body?.rev ?? 0
    if (exact != null && rev !== exact) {
      return {
        saved: false,
        conflict: true,
        revision: rev,
        message: `The profile changed since revision ${exact} (it is at ${rev} now). Nothing was saved: read the routine again (get_routine), show the user what it is now, and ask before trying again.`
      }
    }
    const S = structuredClone(doc) as ProfileState
    const out = change(S)
    if (out.problems)
      return {
        saved: false,
        problems: out.problems,
        next: 'Nothing was saved. Settle these with the user (pick a candidate id, fix a number) and call again.'
      }
    const shown = view(S, out)
    if (dryRun) return { saved: false, dry_run: true, would_save: shown, revision: rev }
    const put = await apiCall(cfg, 'put', { ...opts, input: { state: S, baseRev: rev } })
    if (put.status !== 409) {
      invalidate()
      saves.push(now)
      console.error(`[forklift-mcp] plan saved (${out.what}), rev ${put.body?.rev ?? '?'}`)
      return { saved: true, ...shown, revision: put.body?.rev ?? null }
    }
    if (exact != null) {
      return {
        saved: false,
        conflict: true,
        revision: put.body?.rev ?? null,
        message:
          'Another device saved in between. Nothing was saved: read the routine again and ask the user before trying again.'
      }
    }
    if (!put.body?.state || typeof put.body.state !== 'object' || typeof put.body.rev !== 'number')
      throw fail('EAPI', 'the ForkLift server answered 409 without the current profile; nothing was saved')
    got = { status: 200, body: { state: put.body.state, rev: put.body.rev } }
  }
  throw fail(
    'ECONFLICT',
    `the profile kept changing on the server (${MAX_ATTEMPTS} attempts); nothing was saved, try again in a moment`
  )
}

// The routine as get_routine reads it, from the document just built.
const routineView = (S: ProfileState, id: string) => {
  const p = currentProfile()
  const v: Record<string, unknown> = withProfile(
    { ...p, state: S, user: p?.user ?? { id: localUid() || 'profile', name: '' } },
    () => getRoutine.handler({ routine_id: id })
  )
  delete v.revision
  return { routine: { ...v, weekdays: routineWeekdays(S, id) } }
}

const exerciseSchema = z.object({
  exercise: z
    .string()
    .min(1)
    .max(120)
    .describe(
      'Exercise name as the user said it ("barbell squat"), or an exercise id from search_exercises or an earlier answer (an id never matches the wrong exercise).'
    ),
  sets: z
    .number()
    .int()
    .min(1)
    .max(ROUTINE_LIMITS.maxSets)
    .optional()
    .describe("Number of sets. Omit for the profile's default (3 unless they set their own)."),
  reps: z
    .number()
    .int()
    .min(1)
    .max(ROUTINE_LIMITS.maxReps)
    .optional()
    .describe('Reps per set, for a rep exercise. With reps_min it is the top of the rep range.'),
  reps_min: z
    .number()
    .int()
    .min(1)
    .max(ROUTINE_LIMITS.maxReps)
    .optional()
    .describe(
      'The bottom of a rep range, below reps: "8 to 12" is reps_min 8, reps 12 (what get_routine reads back as reps_min and reps). Only under double, steady or triple progression, set by `policy` here or on the routine.'
    ),
  backoff: z
    .object({
      sets: z.number().int().min(0).max(MAX_BACKOFF_SETS).describe('How many back-off sets. 0 takes them away.'),
      percent: z.number().min(5).max(50).optional().describe('How much lighter than the top set, in percent (15).'),
      reps: z
        .number()
        .int()
        .min(1)
        .max(ROUTINE_LIMITS.maxReps)
        .optional()
        .describe("Reps per back-off set (the exercise's reps when omitted).")
    })
    .optional()
    .describe(
      'Lighter sets after the top ones: "1 heavy set of 5, then 2 sets of 8 at 15% less" is sets 1, reps 5, backoff {sets 2, percent 15, reps 8}. `sets` then counts the top sets only, and only those decide when the weight goes up. Their weight follows the top set.'
    ),
  target_rpe: z
    .number()
    .min(0)
    .max(RPE_TARGET_MAX)
    .optional()
    .describe(
      'The effort to aim for, RPE 6 to 10. A set rated harder makes the sets left that day lighter and repeats the weight next time; one rated much easier can raise it sooner. 0 takes it away.'
    ),
  policy: z
    .enum(POLICY_INPUTS)
    .optional()
    .describe(
      "This exercise's own progression rule, over the routine's (get_routine: policy_override). linear, greyskull, double, steady, triple, undulating, density, ladder or off for reps; time or off for a hold. default takes the override away."
    ),
  superset: z
    .string()
    .max(20)
    .optional()
    .describe(
      'A superset label ("A", "B"). Exercises next to each other with the same label are done as one superset (a pair, a tri-set, a circuit) and rest once, after the round, taking the longest rest_sec of the group. "" takes the exercise out of its superset; omitted, update_routine keeps the group the slot had.'
    ),
  bands: z
    .array(z.string().min(1).max(40))
    .max(4)
    .optional()
    .describe(
      "The resistance bands each set starts with, by the profile's band names or ids (they climb to heavier bands once every set reaches the top of the reps). [] takes them away. Do not give a band's resistance as weight: on a band exercise a weight is refused, since it would stop the bands from moving up."
    ),
  seconds: z
    .number()
    .int()
    .min(1)
    .max(ROUTINE_LIMITS.maxSec)
    .optional()
    .describe('Seconds per set, for a hold (plank). Not with reps.'),
  minutes: z
    .number()
    .int()
    .min(1)
    .max(360)
    .optional()
    .describe(
      'Cardio target duration in whole minutes. Only for cardio-mode slots; distance-mode slots are rejected. A note does not set this numeric target.'
    ),
  speed: z
    .number()
    .positive()
    .optional()
    .describe(
      'Positive cardio target speed in speed_unit, or the profile speed unit when omitted. Omit to keep the existing/default speed. For cardio-mode slots only; distance-mode slots are rejected.'
    ),
  incline: z
    .number()
    .min(0)
    .max(40)
    .optional()
    .describe(
      'Cardio incline in percent (0–40), only on incline-capable cardio such as treadmill/walking in cardio mode. Distance-mode slots are rejected; 0 clears an existing incline.'
    ),
  weight: z
    .number()
    .min(0)
    .optional()
    .describe(
      'Planned load in `unit`; omit or 0 to start from what the user lifted last time. Not on an exercise loaded with bands (use bands).'
    ),
  rest_sec: z
    .number()
    .int()
    .min(0)
    .max(ROUTINE_LIMITS.maxRestSec)
    .optional()
    .describe('Rest after each set, seconds. 0 or omitted: the global rest timer.'),
  note: z.string().max(ROUTINE_LIMITS.maxNote).optional().describe('A note shown with this exercise in the workout.')
})
const weekdaysSchema = z.array(z.enum(WEEKDAYS)).max(7)
const routinePolicySchema = z
  .enum([...POLICIES_FOR.reps, 'default'])
  .describe(
    "The routine's progression rule for its exercises (get_routine: policy): linear, greyskull, double, steady, triple, undulating, density, ladder or off. default follows the profile's. An exercise's own policy wins over it."
  )

export const createRoutineTool = defineTool({
  name: 'create_routine',
  description: [
    'Create a routine in the user\'s ForkLift plan (it syncs to all their devices), e.g. "squat 5 × 5 at 100 kg, plank 3 × 60 s, Tuesdays and Fridays".',
    'Exercises are matched against the library like log_workout: when a name matches several or none, nothing is saved and `problems` lists candidates to put to the user.',
    'Each exercise starts the way picking it in the app starts it; only what you pass is set on top. For cardio, set numeric targets on that exercise, for example {exercise: "treadmill", minutes: 10, speed: 5, incline: 1}. `minutes` is 1–360 whole minutes; `incline` is 0–40 percent on incline-capable cardio. A note is text only and does not set duration. Do not set these fields on a slot already configured in distance mode; change its mode in the app first. `speed` uses top-level `speed_unit` (`kmh` or `mph`), defaulting to the profile unit. `weekdays` puts it on those days of the weekly plan, next to whatever is planned there already.',
    'Rep ranges and progression: `policy` on the routine or an exercise ("double"), and `reps_min` with `reps` for the range, e.g. {exercise: "bench press", reps_min: 8, reps: 12}. Supersets: the same `superset` label on exercises next to each other. Band exercises: `bands` by the profile\'s band names, never a weight.',
    'Call with dry_run: true first when you interpreted anything, show the preview, and save once the user agrees.'
  ].join(' '),
  schema: {
    name: z.string().min(1).max(ROUTINE_LIMITS.maxName).describe('The routine\'s name, e.g. "Push day".'),
    exercises: z
      .array(exerciseSchema)
      .min(1)
      .max(ROUTINE_LIMITS.maxExercises)
      .describe('The exercises in order, each with its targets.'),
    policy: routinePolicySchema.optional(),
    weekdays: weekdaysSchema.optional().describe('The weekdays to plan it on.'),
    unit: z.enum(['kg', 'lb']).optional().describe("The unit weights are given in; defaults to the profile's."),
    speed_unit: z
      .enum(['kmh', 'mph'])
      .optional()
      .describe('The unit cardio speed is given in; defaults to the profile speed unit.'),
    dry_run: z.boolean().optional().describe('Return the preview without saving anything.')
  },
  handler: async (p, { env = stdioConfig(), fetchImpl } = {}) =>
    writePlan({
      env,
      fetchImpl,
      dryRun: p.dry_run === true,
      change: S => {
        const r = createRoutine(S, p)
        return r.problems ? r : { ...r, what: `new routine ${r.routine.id}` }
      },
      view: (S, out) => routineView(S, out.routine.id)
    })
})

export const updateRoutineTool = defineTool({
  name: 'update_routine',
  description: [
    'Change a routine: rename it, replace its exercise list, append exercises, or move it to other weekdays. Use routine_id from list_routines.',
    '`exercises` is the whole new list in order; an exercise named again keeps everything its slot had (rest, warm-ups, progression, notes) except what you pass. For cardio, set numeric targets on the exercise itself, e.g. {exercise: "treadmill", minutes: 10, speed: 5, incline: 1}. `minutes` is 1–360 whole minutes; `incline` is 0–40 percent when supported. Notes are text only and do not set duration. Do not set these fields on a slot already configured in distance mode; change its mode in the app first. `speed` uses top-level `speed_unit` (`kmh` or `mph`), defaulting to the profile unit. `add_exercises` appends. `weekdays` is every day it should be on (it leaves the others); omit it to leave the schedule alone.',
    "Each exercise takes the same reps_min, backoff, target_rpe, policy, superset and bands as in create_routine; `policy` at the top changes the routine's own rule.",
    'Pass expected_revision (from get_routine) when the user confirmed a change against what they saw: if the profile moved since, nothing is saved and you get a conflict to read again.'
  ].join(' '),
  schema: {
    routine_id: z.string().min(1).describe('The routine to change, from list_routines.'),
    name: z.string().min(1).max(ROUTINE_LIMITS.maxName).optional().describe('A new name.'),
    exercises: z
      .array(exerciseSchema)
      .min(1)
      .max(ROUTINE_LIMITS.maxExercises)
      .optional()
      .describe('The whole new exercise list, in order.'),
    add_exercises: z
      .array(exerciseSchema)
      .min(1)
      .max(ROUTINE_LIMITS.maxExercises)
      .optional()
      .describe('Exercises to append to the end.'),
    policy: routinePolicySchema.optional(),
    weekdays: weekdaysSchema.optional().describe('Every weekday it should be on; omit to leave the schedule alone.'),
    unit: z.enum(['kg', 'lb']).optional().describe("The unit weights are given in; defaults to the profile's."),
    speed_unit: z
      .enum(['kmh', 'mph'])
      .optional()
      .describe('The unit cardio speed is given in; defaults to the profile speed unit.'),
    expected_revision: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('The revision the user saw (get_routine): nothing is saved if the profile moved since.'),
    dry_run: z.boolean().optional().describe('Return the preview without saving anything.')
  },
  handler: async (p, { env = stdioConfig(), fetchImpl } = {}) => {
    if (p.name == null && p.exercises == null && p.add_exercises == null && p.weekdays == null && p.policy == null) {
      return {
        saved: false,
        problems: [
          { field: 'routine', problem: 'nothing to change: pass name, exercises, add_exercises, policy or weekdays' }
        ]
      }
    }
    return writePlan({
      env,
      fetchImpl,
      dryRun: p.dry_run === true,
      exact: p.expected_revision ?? null,
      change: S => {
        const r = updateRoutine(S, p.routine_id, p)
        return r.problems ? r : { ...r, what: `routine ${p.routine_id} changed` }
      },
      view: S => routineView(S, p.routine_id)
    })
  }
})

export const deleteRoutineTool = defineTool({
  name: 'delete_routine',
  description:
    'Delete a routine from the plan, and from every weekday and date it was planned on. Logged workouts stay. Only after the user said yes to deleting that routine by name: pass confirm: true and expected_revision from get_routine or list_routines. If the profile changed since, nothing is deleted and you get a conflict to read again.',
  schema: {
    routine_id: z.string().min(1).describe('The routine to delete, from list_routines.'),
    confirm: z.literal(true).describe('The user agreed to delete this routine.'),
    expected_revision: z
      .number()
      .int()
      .min(0)
      .describe('The revision the user saw (get_routine): nothing is deleted if the profile moved since.'),
    dry_run: z.boolean().optional().describe('Return the preview without saving anything.')
  },
  handler: async (p, { env = stdioConfig(), fetchImpl } = {}) => {
    // oxlint-disable-next-line typescript/no-unnecessary-boolean-literal-compare -- tests call the handler without the schema
    if (p.confirm !== true)
      return { saved: false, problems: [{ field: 'confirm', problem: 'ask the user first, then pass confirm: true' }] }
    if (!Number.isInteger(p.expected_revision))
      return {
        saved: false,
        problems: [
          { field: 'expected_revision', problem: 'read the routine first (get_routine) and pass its revision' }
        ]
      }
    return writePlan({
      env,
      fetchImpl,
      dryRun: p.dry_run === true,
      exact: p.expected_revision,
      change: S => {
        const r = removeRoutine(S, p.routine_id)
        return r.problems ? r : { ...r, what: `routine ${p.routine_id} deleted` }
      },
      view: (S, out) => {
        const cleared = Object.keys(out.dropped ?? {})
        return {
          deleted: { id: out.routine.id, name: out.routine.name },
          ...(cleared.length ? { dates_cleared: cleared } : {})
        }
      }
    })
  }
})

export const ROUTINE_TOOLS = [createRoutineTool, updateRoutineTool, deleteRoutineTool]
