// Work and rest, for a number of rounds over the stations. Tabata is 20 on, 10 off, 8 times.
import { t } from '@forklift/core/i18n'
import { INTERVAL_TIMES, fmtStopwatch } from '../../duration.ts'
import { readFields } from './fields.ts'
import type { CfgOf, ModeField, Station, Step, TimedMode } from '../types.ts'

const FIELDS = {
  work: { title: 'Work', icon: 'bolt', min: 5, max: 3600, fallback: 20, times: INTERVAL_TIMES },
  rest: { title: 'Rest', icon: 'timer', min: 0, max: 600, fallback: 10, times: INTERVAL_TIMES },
  rounds: { title: 'Rounds', icon: 'repeat', min: 1, max: 50, fallback: 8 }
} satisfies Record<string, ModeField>

/** Work and rest after every work but the last. The run/walk program counts with this too. */
export const intervalCount = (cfg: CfgOf<'intervals'>, n: number): number =>
  cfg.rounds * n + (cfg.rest > 0 ? cfg.rounds * n - 1 : 0)

/** Step `i` of the intervals: a work step, or the rest before the next one. */
export function intervalStep(cfg: CfgOf<'intervals'>, stations: readonly Station[], i: number): Step {
  const n = stations.length
  if (cfg.rest <= 0) return { k: 'work', m: i % n, r: Math.floor(i / n), sec: cfg.work }
  const w = Math.floor(i / 2)
  if (i % 2 === 0) return { k: 'work', m: w % n, r: Math.floor(w / n), sec: cfg.work }
  const next = w + 1
  const round = next % n === 0
  return { k: 'rest', m: next % n, r: Math.floor(next / n), sec: (round && cfg.roundRest) || cfg.rest, round }
}

export const intervals: TimedMode<CfgOf<'intervals'>> = {
  id: 'intervals',
  name: 'Intervals',
  hint: 'Work, rest, repeat. Tabata is 20 on, 10 off, 8 times.',
  start: { mode: 'intervals' },
  clean: raw => ({ mode: 'intervals', ...readFields(FIELDS, raw) }),
  fields: FIELDS,
  roundRest: true,
  plan: cfg => `${t('{0} on, {1} off', fmtStopwatch(cfg.work), fmtStopwatch(cfg.rest))} × ${cfg.rounds}`,
  rowsPerStation: cfg => cfg.rounds,
  ownTimes: false,
  scoring: 'clock',
  stepCount: (cfg, stations) => intervalCount(cfg, stations.length),
  step: intervalStep
}
