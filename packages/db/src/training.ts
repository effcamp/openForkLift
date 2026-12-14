/* The gym's training and body profile as nutrition's targets and check-in read them (docs/WAVE3.md,
   step 3, area 6): training-day targets and "strength on this diet" come straight from the gym's
   records, not over the old link between the two apps.

   `gymTraining` answers in the shape of the gym's profile document (the fields nutrition's
   `remoteWorkouts` and `remotePlan` already read), so both sides agree on what a workout is.
   `gymBody` is the part of the profile the energy maths needs: sex, birth year, height and the
   goal weight. */
import type { Db } from './index.ts'

const LB_PER_KG = 2.2046226218

export interface GymTraining {
  unit: 'kg' | 'lb'
  /** Finished workouts in the range, oldest first. Without `entries`, only the day and the clock times. */
  workouts: Record<string, unknown>[]
  /** The gym's own exercises: their ids and names. */
  customEx: { id: unknown; name: unknown }[]
  /** Routines: ids and names, for the plan. */
  routines: { id: unknown; name: unknown }[]
  /** The weekly plan ({ '0'..'6': routine ids or 'rest' }) and the day overrides ({ date: ... }). */
  week: Record<string, unknown>
  dayPlan: Record<string, unknown>
}

const parse = (v: unknown): unknown => (typeof v === 'string' ? JSON.parse(v) : v)
const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

async function settings(db: Db, ids: string[]): Promise<Record<string, unknown>> {
  const rows = await db.$client<{ id: string; data: string | null }[]>`
    select id, data::text as data from gym.settings where id = any(${ids}) and deleted_at is null`
  return Object.fromEntries(rows.map(r => [r.id, r.data == null ? null : parse(r.data)]))
}

/** The gym's workouts from `from` to `to` (YYYY-MM-DD, both included) and its plan. */
export async function gymTraining(
  db: Db,
  from: string,
  to: string,
  { entries = true }: { entries?: boolean } = {}
): Promise<GymTraining> {
  const workouts = entries
    ? await db.$client<{ data: string }[]>`
        select data::text as data from gym.workouts
         where deleted_at is null and date between ${from} and ${to} order by date, seq`
    : await db.$client<{ data: string }[]>`
        select jsonb_build_object('d', data->'d', 'start', data->'start', 'end', data->'end')::text as data
          from gym.workouts where deleted_at is null and date between ${from} and ${to} order by date, seq`
  const named = (table: string) =>
    db.$client.unsafe<{ data: string }[]>(
      `select jsonb_build_object('id', data->'id', 'name', data->'name')::text as data from ${table} where deleted_at is null`
    )
  const [customEx, routines, s] = await Promise.all([
    named('gym.exercises'),
    named('gym.routines'),
    settings(db, ['unit', 'week', 'dayPlan'])
  ])
  return {
    unit: s.unit === 'lb' ? 'lb' : 'kg',
    workouts: workouts.map(r => parse(r.data)).filter(isMap),
    customEx: customEx.map(r => parse(r.data) as { id: unknown; name: unknown }),
    routines: routines.map(r => parse(r.data) as { id: unknown; name: unknown }),
    week: isMap(s.week) ? s.week : {},
    dayPlan: isMap(s.dayPlan) ? s.dayPlan : {}
  }
}

export interface GymBody {
  sex: 'male' | 'female' | null
  birthYear: number | null
  heightCm: number | null
  /** The goal weight (`targetW`, kept in the profile's unit) in kg. */
  goalKg: number | null
}

const positive = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)

/** What the gym's profile says about the body: each null when it is not set. */
export async function gymBody(db: Db): Promise<GymBody> {
  const s = await settings(db, ['unit', 'sex', 'birthYear', 'heightCm', 'targetW'])
  const goal = positive(s.targetW)
  const goalKg = goal == null ? null : Math.round((s.unit === 'lb' ? goal / LB_PER_KG : goal) * 10) / 10
  const year = positive(s.birthYear)
  return {
    sex: s.sex === 'male' || s.sex === 'female' ? s.sex : null,
    birthYear: year == null ? null : Math.round(year),
    heightCm: positive(s.heightCm),
    goalKg: goalKg != null && goalKg >= 20 && goalKg <= 400 ? goalKg : null
  }
}
