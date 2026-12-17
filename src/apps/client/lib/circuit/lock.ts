// The run with the phone asleep: the alarms to book ahead, and the clock its notification shows.
import { runStep, stepEndsAt } from './run.ts'
import { capOf, stepAt } from './steps.ts'
import type { Run, Step } from './types.ts'

/**
 * The boundaries the phone rings while the page sleeps (lib/rest-alert.ts cues): the end of the
 * current fixed step at `at`, then the next fixed ones, as `{ at, title, cues: [{ dt, title }] }`.
 * Stops at an open step (a reps station of a circuit), where only a tap moves on. AMRAP with an
 * open station: just the cap. null when nothing is fixed. `words` names the steps (i18n lives
 * in the caller): { work(name, step), rest(name, step), end() }.
 */
export interface LockCues {
  at: number
  title: string
  cues: { dt: number; title: string }[]
}
export function lockCues(
  run: Run | null | undefined,
  words: { work: (name: string, step: Step) => string; rest: (name: string, step: Step) => string; end: () => string },
  nameOf: (id: string | undefined) => string,
  max: number = 16
): LockCues | null {
  if (!run || run.ended || run.paused != null) return null
  const end = stepEndsAt(run)
  if (end == null) return run.capEndsAt ? { at: run.capEndsAt, title: words.end(), cues: [] } : null
  if (run.capEndsAt && run.capEndsAt <= end) return { at: run.capEndsAt, title: words.end(), cues: [] }
  const titleFor = (i: number): string => {
    const s = stepAt(run.cfg, run.stations, i)
    if (!s) return words.end()
    const nm = nameOf(run.stations[s.m]?.id)
    return s.k === 'work' ? words.work(nm, s) : words.rest(nm, s)
  }
  const cues: LockCues['cues'] = []
  let t = end,
    i = run.i + 1
  while (cues.length < max) {
    const s = stepAt(run.cfg, run.stations, i)
    if (s?.sec == null) break
    const next = t + s.sec * 1000
    if (run.capEndsAt && next >= run.capEndsAt) {
      cues.push({ dt: run.capEndsAt - end, title: words.end() })
      break
    }
    i += 1
    cues.push({ dt: next - end, title: titleFor(i) })
    t = next
    if (!stepAt(run.cfg, run.stations, i)) break
  }
  return { at: end, title: titleFor(run.i + 1), cues }
}

/**
 * The run's clock for the phone's notification, which knows a rest
 * and a hold: `{ kind: 'rest' | 'hold', endsAt, total, left, paused }`, or null (no run, or an open
 * station with nothing to count down). Get ready and rests are a rest; a timed work step (an
 * interval, a timed station) a hold; an open AMRAP station counts down the cap.
 */
export interface CircuitClock {
  kind: 'rest' | 'hold'
  endsAt: number
  total: number | null
  left: number
  paused: boolean
}
export function circuitClock(run: Run | null | undefined, now: number = Date.now()): CircuitClock | null {
  if (!run || run.ended) return null
  const step = runStep(run)
  if (!step) return null
  let end = stepEndsAt(run),
    total = step.sec
  if (end == null && run.capEndsAt) {
    end = run.capEndsAt
    total = capOf(run.cfg)
  }
  if (end == null) return null
  const restLike = step.k !== 'work' || (step.emom && run.split)
  const paused = run.paused != null
  return {
    kind: restLike ? 'rest' : 'hold',
    endsAt: end,
    total,
    left: Math.max(1, Math.ceil((end - (run.paused ?? now)) / 1000)),
    paused
  }
}
