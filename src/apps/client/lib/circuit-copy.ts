// The words of a circuit (lib/circuit.ts): what each mode is called, its one-line plan, what the
// player says out loud and what the history shows. A mode's own words are with the mode (circuit/modes/).
import { t, tn } from '@forklift/core/i18n'
import type { State } from '@forklift/core/model'
import { offeredTimers, timedModeOf, type CircuitCfg, type Compared } from './circuit.ts'
import { fmtStopwatch } from './duration.ts'

/** What names a group's mode (lib/circuit.ts CircuitCfg, or a result saved from before). */
interface CfgLike {
  mode?: string
  program?: string
}
/** A finished run's score (lib/circuit.ts CircuitResult), or one saved from before. */
interface ResultLike extends CfgLike {
  rounds?: number
  extra?: number
  sec?: number
  cfg?: CfgLike | null
}
/** Where a run is (lib/circuit.ts Step). */
interface StepLike {
  k?: string
  r: number
  m: number
  side?: string | boolean
  warm?: boolean
  round?: boolean
}

/** The name of a group's mode; a group that is not on the clock is a superset. */
export const modeName = (cfg: CfgLike | null | undefined): string => t(timedModeOf(cfg)?.name ?? 'Superset')

/** The modes to choose from, as a picker lists them, without the ones switched off in Settings. */
export const modeOptions = (S: Pick<State, 'timersOff'>, current?: string) =>
  offeredTimers(S, current).map(mode => ({ value: mode.id, label: t(mode.name), subtitle: t(mode.hint) }))

/** The plan in one line: "EMOM · every 1:00, 10 times". */
export function circuitLine(cfg: CircuitCfg | null | undefined): string {
  return cfg ? `${modeName(cfg)} · ${timedModeOf(cfg)?.plan(cfg) ?? ''}` : ''
}

/** A saved result in a line: "6 rounds + 4 reps" for AMRAP, "3 rounds · 4:12" otherwise. */
export function resultLine(res: ResultLike | null | undefined): string {
  if (!res) return ''
  const scoring = timedModeOf(res)?.scoring
  if (scoring === 'reps') return t('{0} rounds + {1} reps', res.rounds, res.extra)
  if (scoring === 'clock') return `${modeName(res.cfg ?? res)} · ${fmtStopwatch(res.sec)}`
  return `${tn('{0} round', '{0} rounds', res.rounds)} · ${fmtStopwatch(res.sec)}`
}

/** Today against last time (lib/circuit.ts compareResult), or ''. */
export function compareLine(cmp: Compared | null | undefined): string {
  if (!cmp) return ''
  if (cmp.kind === 'same') return t('Same as last time. Consistency is a superpower.')
  if (cmp.kind === 'rounds')
    return cmp.delta > 0
      ? t('{0} more rounds than last time', cmp.delta)
      : t('{0} fewer rounds than last time', -cmp.delta)
  if (cmp.kind === 'reps')
    return cmp.delta > 0 ? t('{0} more reps than last time', cmp.delta) : t('{0} fewer reps than last time', -cmp.delta)
  return cmp.delta < 0
    ? t('Round {0} today: {1} s faster than last time', cmp.round, -cmp.delta)
    : t('Round {0} today: {1} s slower than last time', cmp.round, cmp.delta)
}

/** The player's round counter: "Round 2 of 5", "Interval 4 of 10", AMRAP just "Round 3". */
export function roundLabel(cfg: CircuitCfg, step: StepLike | null | undefined, stations: number): string {
  if (!step || step.k === 'prep') return t('Get ready')
  if (step.warm) return t('Warm-up walk')
  const counter = timedModeOf(cfg)?.counter?.(cfg, step, stations)
  if (counter) return counter
  const rounds = 'rounds' in cfg ? cfg.rounds : 0
  return t('Round {0} of {1}', Math.min(step.r + 1, rounds), rounds)
}

/** What the voice and the lock screen say when a step begins. */
export const cueWords = {
  work: (name: string, step: StepLike | null | undefined): string => {
    const nm = step?.side ? `${name} ${step.side === 'L' ? t('Left') : t('Right')}` : name
    return step?.r === 0 || step?.m !== 0 ? t('Go! {0}', nm) : t('Round {0}. Go! {1}', step.r + 1, nm)
  },
  // Between the sides of a hold: the same station again, the other side.
  rest: (name: string, step: StepLike | null | undefined): string =>
    step?.warm
      ? t('Warm-up walk. Easy does it.')
      : step?.side
        ? t('Switch sides')
        : step?.round
          ? t('Round done. Breathe. {0} is next', name)
          : t('Rest. {0} is next', name),
  end: (): string => t('Time! That’s the circuit.')
}
