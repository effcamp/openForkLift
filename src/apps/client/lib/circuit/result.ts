// What a finished run comes to: its score, how it compares with last time, and what to ask next time.
import { isWarmupRow } from '@forklift/core/workout-model'
import { textOf } from '@forklift/core/text'
import { timedModeOf } from './modes/index.ts'
import type { ProgramAdvance } from './program.ts'
import type { CircuitCfg, CircuitMode, Run, RunLogEntry } from './types.ts'

/** What a finished run leaves on the saved workout (`circuits`). */
export interface CircuitResult {
  sg: string | null
  mode: CircuitMode
  ids: (string | undefined)[]
  rounds: number
  extra: number
  roundTimes: number[]
  sec: number
  cfg: CircuitCfg
  ended: 'done' | 'cap' | 'stopped'
  name?: string
  stations: { id: string | undefined; done: number }[]
  advance?: ProgramAdvance | null
}
/** Full rounds and how long each took, and the reps of the round after them. */
function scoreOf(run: Run, work: readonly RunLogEntry[], partialReps: unknown) {
  const n = run.stations.length
  const byRound = new Map<number, RunLogEntry[]>()
  for (const x of work) {
    const g = byRound.get(x.r) ?? []
    g.push(x)
    byRound.set(x.r, g)
  }
  let rounds = 0
  const roundTimes: number[] = []
  for (let r = 0; byRound.has(r) && new Set((byRound.get(r) ?? []).map(x => x.m)).size === n; r++) {
    rounds++
    const g = byRound.get(r) ?? []
    roundTimes.push(Math.max(1, Math.round((Math.max(...g.map(x => x.to)) - Math.min(...g.map(x => x.from))) / 1000)))
  }
  let extra = 0
  for (const x of byRound.get(rounds) ?? [])
    if (run.stations[x.m]?.mode === 'reps') extra += Math.max(0, Math.round(x.reps || 0))
  extra += Math.max(0, Math.round(Number(partialReps) || 0))
  return { rounds, extra, roundTimes }
}

/**
 * What the workout keeps of a run: `{ sg, mode, ids, rounds, extra, roundTimes, sec, cfg, ended }`.
 * `rounds` full rounds done (every station logged), `extra` the reps of the round after them (the
 * AMRAP score's "+ 4"), `roundTimes` the seconds each full round took from its first station to
 * its last, rests between stations included, the round rest not. `partialReps` from the player's
 * "how many did you get" for the station the cap caught you in.
 */
export function runResult(
  run: Run,
  { partialReps = 0, name = '' }: { partialReps?: unknown; name?: unknown } = {}
): CircuitResult {
  const work = run.log.filter(x => !x.skipped)
  const { rounds, extra, roundTimes } = scoreOf(run, work, partialReps)
  const from = run.workFrom ?? run.startedAt
  const sec = Math.max(0, Math.round(((run.endedAt ?? from) - from) / 1000))
  const { roundRest: _rr, ...cfg } = run.cfg
  const clean = textOf(name || '')
    .trim()
    .slice(0, 40)
  return {
    sg: run.sg,
    mode: run.cfg.mode,
    ids: [...new Set(run.stations.map(s => s.id))],
    rounds,
    extra,
    roundTimes,
    sec,
    cfg,
    ended: run.ended || 'stopped',
    ...(clean ? { name: clean } : {}),
    stations: run.stations.map((s, m) => ({ id: s.id, done: work.filter(x => x.m === m).length }))
  }
}

/** The last result of the same circuit (same mode, same exercises) before workout `beforeId`, or null. */
type ResultKey = { mode?: unknown; ids?: readonly unknown[] }
export function previousResult<C extends ResultKey>(
  workouts: readonly ({ id?: string; circuits?: C[] } | null | undefined)[] | null | undefined,
  result: ResultKey,
  beforeId: string | null = null
): C | null {
  const key = (r: ResultKey) => textOf(r.mode) + '|' + (r.ids ?? []).join(',')
  const want = key(result)
  // Array.isArray would widen the list to any[].
  const list: readonly ({ id?: string; circuits?: C[] } | null | undefined)[] = Array.isArray(workouts) ? workouts : []
  for (let i = list.length - 1; i >= 0; i--) {
    const w = list[i]
    if (!w || (beforeId != null && w.id === beforeId)) continue
    for (const c of w.circuits ?? []) if (key(c) === want) return c
  }
  return null
}

/**
 * Today against last time, one line's worth: AMRAP by score, the others by round time.
 * `{ kind: 'score', delta }` (reps of difference, rounds × stations' reps not needed: a round
 * counts as more than any extra), or `{ kind: 'round', round, delta }` for the round that moved
 * most (negative: faster), or null.
 */
export type Compared =
  | { kind: 'rounds'; delta: number }
  | { kind: 'reps'; delta: number }
  | { kind: 'round'; round: number; delta: number }
  | { kind: 'same' }
type Comparable = { mode?: string; rounds?: number; extra?: number; roundTimes?: number[] }
export function compareResult(
  today: Comparable | null | undefined,
  last: Comparable | null | undefined
): Compared | null {
  if (!today || !last) return null
  if (timedModeOf(today)?.scoring === 'reps') {
    if (today.rounds !== last.rounds) return { kind: 'rounds', delta: Number(today.rounds) - Number(last.rounds) }
    if (today.extra !== last.extra) return { kind: 'reps', delta: Number(today.extra) - Number(last.extra) }
    return { kind: 'same' }
  }
  let best: { kind: 'round'; round: number; delta: number } | null = null
  const k = Math.min(today.roundTimes?.length || 0, last.roundTimes?.length || 0)
  for (let r = 0; r < k; r++) {
    const delta = Number(today.roundTimes?.[r]) - Number(last.roundTimes?.[r])
    if (!best || Math.abs(delta) > Math.abs(best.delta)) best = { kind: 'round', round: r + 1, delta }
  }
  return best && best.delta !== 0 ? best : best ? { kind: 'same' } : null
}

/**
 * Next time, per station (the simple part of progression): a bodyweight or unloaded reps station
 * that hit its reps in every round it was done gets one more rep, a timed station of a circuit or
 * AMRAP five more seconds. Loaded stations are left to the progression engine, which already
 * moves their weight from these same sets. `[{ idx, id, field: 'reps' | 'sec', from, to }]`.
 */
export interface StationSuggestion {
  idx: number
  id: string | undefined
  field: 'reps' | 'sec'
  from: number
  to: number
}
export function stationSuggestions(
  run: Run | null | undefined,
  entries: readonly ({ sets?: Record<string, unknown>[] } | null | undefined)[] | null | undefined
): StationSuggestion[] {
  const out: StationSuggestion[] = []
  // Only a run that went the distance says anything about next time.
  if (!run || run.ended === 'stopped') return out
  const ownTimes = timedModeOf(run.cfg)?.ownTimes
  run.stations.forEach(s => {
    const rows = (entries?.[s.idx]?.sets ?? []).filter(x => !isWarmupRow(x) && x.done)
    if (!rows.length) return
    if (s.mode === 'reps' && !(s.w > 0) && s.reps > 0 && rows.every(x => (Number(x.r) || 0) >= s.reps))
      out.push({ idx: s.idx, id: s.id, field: 'reps', from: s.reps, to: s.reps + 1 })
    else if (s.mode === 'time' && s.sec > 0 && ownTimes && rows.every(x => (Number(x.sec) || 0) >= s.sec))
      out.push({ idx: s.idx, id: s.id, field: 'sec', from: s.sec, to: s.sec + 5 })
  })
  return out
}
