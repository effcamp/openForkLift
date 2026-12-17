// The run: which step is on and since when, moved by the clock, Done, Skip, Pause and Stop. It is the
// same for every mode; what the steps are comes from steps.ts.
import { cleanCircuit } from './config.ts'
import { capOf, stepAt } from './steps.ts'
import type { Run, RunCfg, RunEvent, RunLogEntry, Station, Step } from './types.ts'

/**
 * A new run, waiting on its first step (get ready). Plain data: it is kept across a reload.
 * `adj` holds what you changed on the player (reps, weight per station) for the rounds to come.
 */
export function startRun(
  {
    wid,
    sg,
    unit,
    cfg,
    stations,
    roundRest = 0
  }: {
    wid?: string | null
    sg?: string | null
    unit: readonly number[]
    cfg: unknown
    stations: Station[]
    roundRest?: number
  },
  now: number = Date.now()
): Run {
  // A config that does not clean up makes a run with no steps.
  const c = { ...cleanCircuit(cfg), ...(roundRest > 0 ? { roundRest: Math.round(roundRest) } : {}) } as RunCfg
  return {
    v: 1,
    wid: wid ?? null,
    sg: sg ?? null,
    unit: [...unit],
    cfg: c,
    stations,
    i: 0,
    at: now,
    startedAt: now,
    paused: null,
    capEndsAt: null,
    split: null,
    log: [],
    ended: null,
    adj: {}
  }
}

export const runStep = (run: Run | null | undefined): Step | null => (run ? stepAt(run.cfg, run.stations, run.i) : null)

/** When the current step ends by the clock (ms), or null for an open step / a paused run. */
export function stepEndsAt(run: Run | null | undefined): number | null {
  const s = runStep(run)
  if (!run || s?.sec == null) return null
  return run.at + s.sec * 1000
}

/** Seconds left in the current step (or on the AMRAP cap for an open step), at `now`. */
export function leftOf(run: Run | null | undefined, now: number = Date.now()): number | null {
  const t = run?.paused ?? now
  const end = stepEndsAt(run)
  if (end != null) return Math.max(0, Math.ceil((end - t) / 1000))
  if (run?.capEndsAt) return Math.max(0, Math.ceil((run.capEndsAt - t) / 1000))
  return null
}

function begin(run: Run, i: number, at: number, events: RunEvent[]): void {
  const step = stepAt(run.cfg, run.stations, i)
  if (!step) {
    run.ended = run.ended || 'done'
    run.endedAt = at
    events.push({ type: 'end', reason: 'done', at })
    return
  }
  run.i = i
  run.at = at
  run.split = null
  if (step.k !== 'prep' && run.workFrom == null) run.workFrom = at
  // The AMRAP cap starts with the first work step, never during get ready.
  const cap = capOf(run.cfg)
  if (cap != null && step.k === 'work' && run.capEndsAt == null) run.capEndsAt = at + cap * 1000
  events.push({ type: 'step', step, i, at })
}

function closeWork(run: Run, at: number, events: RunEvent[], { skipped = false }: { skipped?: boolean } = {}): void {
  const step = runStep(run)
  if (step?.k !== 'work') return
  // An EMOM interval is logged at Done (its split); its end only moves the clock on.
  if (step.emom && run.split && run.log.at(-1)?.i === run.i) return
  const from = run.at
  // EMOM: the work ended at Done (the split), the rest of the minute was rest.
  const to = step.emom && run.split ? run.split : at
  const now: Partial<Station> = stationNow(run, step.m) ?? {}
  const entry: RunLogEntry = {
    i: run.i,
    m: step.m,
    r: step.r,
    from,
    to,
    reps: now.reps || 0,
    ...(now.w ? { w: now.w } : {}),
    ...(skipped ? { skipped: true } : {})
  }
  run.log.push(entry)
  events.push({ type: skipped ? 'skip' : 'work', ...entry, sec: Math.max(1, Math.round((to - from) / 1000)) })
}

/**
 * Moves the clock to `now`: every fixed step whose time ran out is closed at its own end and the
 * next one begins there, and the AMRAP cap ends the run at the cap. `{ run, events }`, run copied.
 */
export function tickRun<R extends Run | null | undefined>(
  prev: R,
  now: number = Date.now()
): { run: R; events: RunEvent[] } {
  if (!prev || prev.ended || prev.paused != null) return { run: prev, events: [] }
  const run: Run = { ...prev, log: [...prev.log] }
  const events: RunEvent[] = []
  for (let guard = 0; guard < 2000 && !run.ended; guard++) {
    const end = stepEndsAt(run)
    const cap = run.capEndsAt
    if (cap != null && now >= cap && (end == null || cap <= end)) {
      // Time: an open station is the partial one (its reps are asked for afterwards).
      const step = runStep(run)
      run.ended = 'cap'
      run.endedAt = cap
      run.partial = step?.k === 'work' ? { m: step.m, r: step.r } : null
      events.push({ type: 'end', reason: 'cap', at: cap })
      break
    }
    if (end == null || now < end) break
    closeWork(run, end, events)
    begin(run, run.i + 1, end, events)
  }
  return { run: run as R, events }
}

// Ended or paused: Done and Skip leave it as it is.
const standsStill = (run: Run): boolean => !!run.ended || run.paused != null

/**
 * Done on the current station. An open step closes now and the next begins; an EMOM interval
 * only notes when you finished (the rest of it is rest). Get ready and rests: go now.
 */
export function doneStep<R extends Run | null | undefined>(
  prev: R,
  now: number = Date.now()
): { run: R | Run; events: RunEvent[] } {
  const ticked = tickRun(prev, now)
  if (!ticked.run || standsStill(ticked.run)) return ticked
  const run = { ...ticked.run, log: [...ticked.run.log] }
  const events = [...ticked.events]
  const step = runStep(run)
  if (!step) return { run, events }
  if (step.k === 'work' && step.emom) {
    if (!run.split) {
      run.split = now
      closeWork(run, now, events)
      events.push({ type: 'split', i: run.i, at: now })
    }
    return { run, events }
  }
  if (step.k === 'work') closeWork(run, now, events)
  begin(run, run.i + 1, now, events)
  return { run, events }
}

/** Skip: a station is left out (nothing logged), a rest or get ready ends now. */
export function skipStep<R extends Run | null | undefined>(
  prev: R,
  now: number = Date.now()
): { run: R | Run; events: RunEvent[] } {
  const ticked = tickRun(prev, now)
  if (!ticked.run || standsStill(ticked.run)) return ticked
  const run = { ...ticked.run, log: [...ticked.run.log] }
  const events = [...ticked.events]
  const step = runStep(run)
  if (!step) return { run, events }
  if (step.k === 'work') {
    // An EMOM interval you already finished keeps its reps: Skip just starts the next one now.
    if (step.emom && run.split) closeWork(run, now, events)
    else closeWork(run, now, events, { skipped: true })
  }
  begin(run, run.i + 1, now, events)
  return { run, events }
}

export function pauseRun<R extends Run | null | undefined>(run: R, now: number = Date.now()): R | Run {
  if (!run || run.ended || run.paused != null) return run
  return { ...tickRun(run, now).run, paused: now }
}

/** Resume: every clock of the run moves out by the time it stood still. */
export function resumeRun<R extends Run | null | undefined>(run: R, now: number = Date.now()): R | Run {
  if (run?.paused == null) return run
  const d = Math.max(0, now - run.paused)
  const mv = <V extends number | null | undefined>(v: V): V => (v == null ? v : ((v + d) as V))
  return {
    ...run,
    paused: null,
    at: run.at + d,
    split: mv(run.split),
    capEndsAt: mv(run.capEndsAt),
    workFrom: mv(run.workFrom),
    startedAt: run.startedAt + d,
    log: run.log.map(x => ({ ...x }))
  }
}

/** Stop here: the run ends now with what was logged. */
export function stopRun<R extends Run | null | undefined>(
  prev: R,
  now: number = Date.now()
): { run: R | Run; events: RunEvent[] } {
  if (!prev || prev.ended) return { run: prev, events: [] }
  const t = prev.paused ?? now
  const { run: r0, events } = tickRun({ ...prev, paused: null }, t)
  const run: Run = { ...r0, log: [...r0.log] }
  if (!run.ended) {
    const step = runStep(run)
    run.ended = 'stopped'
    run.endedAt = t
    run.partial = step?.k === 'work' && !step.emom ? { m: step.m, r: step.r } : null
    // An EMOM interval you finished before stopping counts.
    if (step?.k === 'work' && step.emom && run.split) closeWork(run, t, events)
    events.push({ type: 'end', reason: 'stopped', at: t })
  }
  return { run, events }
}

/** What the player shows for station `m` this round: its plan with your changes on the player. */
export function stationNow(run: Run | null | undefined, m: number): Station | null {
  const s = run?.stations?.[m]
  if (!s) return null
  const a = run.adj?.[m] ?? {}
  return { ...s, ...(a.reps != null ? { reps: a.reps } : {}), ...(a.w != null ? { w: a.w } : {}) }
}
