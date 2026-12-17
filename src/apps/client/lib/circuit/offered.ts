// Which timed modes the app offers (Settings → Workout → Fine-tuning → Timed workouts). It is about the
// pickers and nothing else: a routine on a mode that was switched off runs as before.
import { TIMED_MODES, timedModeOf } from './modes/index.ts'
import type { Routine, State } from '@forklift/core/model'
import type { TimedMode } from './types.ts'

type Switches = Pick<State, 'timersOff'>

export const isTimerOff = (S: Switches, id: string): boolean => !!S.timersOff?.includes(id)

/** The modes to choose from, without the ones switched off. `current`, the one chosen now, stays. */
export const offeredTimers = (S: Switches, current?: string): TimedMode[] =>
  TIMED_MODES.filter(mode => mode.id === current || !isTimerOff(S, mode.id))

/** Switch a mode off, or on again. Modes this version does not know stay as another device left them. */
export function switchTimer(S: Switches, id: string, on: boolean): void {
  const others = (S.timersOff ?? []).filter(x => x !== id)
  S.timersOff = on ? others : [...others, id]
}

/** The routines with a group that runs on this mode. */
export const routinesOnTimer = (S: Pick<State, 'routines'>, id: string): Routine[] =>
  (S.routines ?? []).filter(r => r.ex.some(e => timedModeOf(e.sgCircuit)?.id === id))
