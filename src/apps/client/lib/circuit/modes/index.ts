// The timed modes, in the order the app lists them. A new one is an object like these in a file of
// its own, and a line here (docs/design/TIMED_MODES.md).
import { circuit } from './circuit.ts'
import { amrap } from './amrap.ts'
import { emom } from './emom.ts'
import { intervals } from './intervals.ts'
import { runwalk } from './runwalk.ts'
import type { TimedMode } from '../types.ts'

export const TIMED_MODES: readonly TimedMode[] = [circuit, amrap, emom, intervals, runwalk]

const byId = new Map(TIMED_MODES.map(mode => [mode.id, mode]))

/** A mode by the id the pickers use. */
export const timedModeById = (id: string): TimedMode | undefined => byId.get(id)

/**
 * The mode a saved config or a saved result runs on: its program's when it has one, else its mode's.
 * Undefined for anything that is not on the clock.
 */
export function timedModeOf(cfg: { mode?: unknown; program?: unknown } | null | undefined): TimedMode | undefined {
  const own = TIMED_MODES.find(m => m.start.mode === cfg?.mode && m.start.program === cfg?.program)
  return own ?? TIMED_MODES.find(m => m.id === cfg?.mode)
}
