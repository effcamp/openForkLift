// The gym's finished workouts and plan, as nutrition reads them: day summaries (sets, volume, the best
// estimate of each lift) and the routine planned for each of the next two weeks' days. Nothing in the
// gym's records is trusted to have the right type.
import { LIFTS, e1rm, type LiftBest } from '@/lib/training'

/** The part of the gym's profile document that says how a person trains. */
export interface GymTrainingState {
  unit?: unknown
  workouts?: { d?: unknown; name?: unknown; start?: unknown; end?: unknown; prs?: unknown; entries?: { id?: unknown; sets?: { done?: unknown; w?: unknown; r?: unknown; phase?: unknown }[] }[] }[]
  customEx?: { id?: unknown; name?: unknown }[]
  routines?: { id?: unknown; name?: unknown }[]
  week?: Record<string, unknown>
  dayPlan?: Record<string, unknown>
}

export interface WorkoutSummary {
  d: string
  name: string
  minutes: number | null
  sets: number
  prs: number
  /** working sets only, kg × reps */
  volumeKg?: number
  /** best estimated one-rep max per recognised lift in this session */
  lifts?: LiftBest[]
  /** when the session ended (epoch ms) */
  endMs?: number
}

/** Completed workouts as day summaries (the last 400 days), newest last. */
export function workoutSummaries(state: GymTrainingState, today = new Date().toISOString().slice(0, 10)): WorkoutSummary[] {
  const cutoff = new Date(Date.parse(today + 'T12:00:00Z') - 400 * 86_400_000).toISOString().slice(0, 10)
  const out: WorkoutSummary[] = []
  const lb = state.unit === 'lb'
  const own = new Map<string, string>()
  for (const c of state.customEx ?? []) if (typeof c?.id === 'string' && typeof c.name === 'string' && c.name.trim()) own.set(c.id, c.name.trim().slice(0, 60))
  for (const w of state.workouts ?? []) {
    if (typeof w?.d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(w.d) || w.d < cutoff) continue
    const minutes = typeof w.start === 'number' && typeof w.end === 'number' && w.end > w.start ? Math.round((w.end - w.start) / 60_000) : null
    let sets = 0
    let volume = 0
    const best = new Map<string, LiftBest>()
    for (const e of w.entries ?? []) {
      const id = typeof e?.id === 'string' ? e.id : null
      const key = id ? (LIFTS[id] ?? null) : null
      const name = id && !key ? (own.get(id) ?? null) : null
      for (const x of e?.sets ?? []) {
        if (x?.done === false) continue
        sets++
        // working sets only: warm-ups are not training volume and not a strength estimate
        if (x?.phase === 'warmup' || typeof x?.w !== 'number' || typeof x?.r !== 'number') continue
        const kg = lb ? x.w * 0.45359237 : x.w
        if (!(kg > 0) || !(x.r > 0) || kg > 1000 || x.r > 100) continue
        volume += kg * x.r
        const est = id && (key || name) ? e1rm(kg, x.r) : null
        if (est && id && est > (best.get(id)?.e1rm ?? 0)) best.set(id, { id, key, name, e1rm: Math.round(est * 10) / 10 })
      }
    }
    out.push({
      d: w.d,
      name: typeof w.name === 'string' && w.name.trim() ? w.name.trim().slice(0, 60) : 'Workout',
      minutes: minutes && minutes < 600 ? minutes : null,
      sets,
      prs: Array.isArray(w.prs) ? w.prs.length : 0,
      ...(volume > 0 ? { volumeKg: Math.round(volume) } : {}),
      ...(best.size ? { lifts: [...best.values()] } : {}),
      ...(typeof w.end === 'number' && w.end > 0 ? { endMs: w.end } : {}),
    })
  }
  return out.sort((a, b) => a.d.localeCompare(b.d))
}

/** The plan for the next two weeks: a day override, else the weekly plan. */
export function plannedDays(state: GymTrainingState, today = new Date().toISOString().slice(0, 10)): Record<string, string> {
  const names = new Map((state.routines ?? []).filter((r) => typeof r?.id === 'string').map((r) => [r.id as string, typeof r.name === 'string' ? r.name.slice(0, 60) : 'Workout']))
  const plan: Record<string, string> = {}
  for (let i = 0; i < 14; i++) {
    const date = new Date(Date.parse(today + 'T12:00:00Z') + i * 86_400_000)
    const iso = date.toISOString().slice(0, 10)
    // a day holds a list of routine ids; one id in old states
    const ids = (v: unknown): string[] => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
    const over = ids(state.dayPlan?.[iso])
    const day = over.length ? over : ids(state.week?.[String(date.getUTCDay())])
    const known = day.filter((id) => names.has(id)).map((id) => names.get(id)!)
    if (known.length) plan[iso] = known.join(' + ').slice(0, 80)
    else if (day.includes('rest')) plan[iso] = 'rest'
  }
  return plan
}
