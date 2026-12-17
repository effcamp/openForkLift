// A program moves its own settings up as you finish its sessions (the run/walk ladder).
import { cleanCircuit, setCircuit } from './config.ts'
import { timedModeOf } from './modes/index.ts'
import type { CircuitCfg, CircuitMember } from './types.ts'

/** True when a run/walk session was finished as planned (every step, not stopped early). */
export const finishedAsPlanned = (result: { ended?: string } | null | undefined): boolean => result?.ended === 'done'

/** The run/walk program after a session: three finished sessions move it up a level. */
export function nextProgram(cfg: unknown, result: { ended?: string } | null | undefined): CircuitCfg | null {
  const c = cleanCircuit(cfg)
  return c && finishedAsPlanned(result) ? (timedModeOf(c)?.advance?.(c) ?? c) : c
}

/**
 * What a finished run/walk session earns its routine, as a step to take once the workout is
 * saved: { rid, sg, from, to }, or null when it earns nothing (stopped early, not a run/walk, no
 * routine, already at the top). The finished run only notes it on the session (store/useCircuit.ts
 * finish); the routine moves when the workout is finished and saved (applyProgramAdvances), so a
 * workout that is then discarded leaves the ladder where it was.
 */
export interface ProgramAdvance {
  rid: string
  sg: string
  from: CircuitCfg
  to: CircuitCfg
}
export function programAdvance(
  cfg: unknown,
  result: { sg?: string | null; ended?: string } | null | undefined,
  rid: string | null | undefined
): ProgramAdvance | null {
  const from = cleanCircuit(cfg)
  if (!from || !timedModeOf(from)?.advance || rid == null || !result?.sg) return null
  const to = nextProgram(cfg, result)
  if (!to || JSON.stringify(to) === JSON.stringify(from)) return null
  return { rid, sg: result.sg, from, to }
}

/**
 * The steps noted on a session's circuit results (programAdvance), taken on `routines` (mutated).
 * Only from where the step was noted: a routine edited since, or a step already taken (the same
 * session saved again after a reopen), is left as it is. Returns how many routines moved.
 */
export function applyProgramAdvances(
  routines: readonly ({ id?: string; ex?: (CircuitMember | null)[] } | null | undefined)[] | null | undefined,
  circuits: unknown
): number {
  let moved = 0
  for (const c of Array.isArray(circuits)
    ? (circuits as ({ advance?: Partial<ProgramAdvance> | null } | null)[])
    : []) {
    const a = c?.advance
    if (!a?.sg) continue
    const r = (routines ?? []).find(x => x?.id === a.rid)
    const slot = r?.ex?.find(e => e && e.sg === a.sg)
    if (!r?.ex || !slot || JSON.stringify(cleanCircuit(slot.sgCircuit)) !== JSON.stringify(cleanCircuit(a.from)))
      continue
    setCircuit(r.ex, a.sg, a.to)
    moved++
  }
  return moved
}

/** The circuit results as a saved workout keeps them: without the step for the routine. */
export const withoutAdvances = <C extends object | null | undefined>(
  circuits: readonly C[]
): (C | Omit<NonNullable<C>, 'advance'>)[] =>
  circuits.map(c => {
    if (!c || !('advance' in c)) return c
    const { advance: _a, ...rest } = c
    return rest
  })
