// The stations again and again until the time cap runs out. The score is the full rounds plus the
// reps of the round you were in.
import { t } from '@forklift/core/i18n'
import { CAP_TIMES, fmtStopwatch } from '../../duration.ts'
import { ownTime, readFields } from './fields.ts'
import type { CfgOf, ModeField, TimedMode } from '../types.ts'

const FIELDS = {
  cap: { title: 'Time cap', icon: 'stopwatch', min: 60, max: 3600, fallback: 600, times: CAP_TIMES }
} satisfies Record<string, ModeField>

export const amrap: TimedMode<CfgOf<'amrap'>> = {
  id: 'amrap',
  name: 'AMRAP',
  hint: 'As many rounds as you can before the clock says stop.',
  start: { mode: 'amrap' },
  clean: raw => ({ mode: 'amrap', ...readFields(FIELDS, raw) }),
  fields: FIELDS,
  plan: cfg => t('{0} on the clock', fmtStopwatch(cfg.cap)),
  // Rows are added as the rounds go by.
  rowsPerStation: () => 1,
  ownTimes: true,
  scoring: 'reps',
  cap: cfg => cfg.cap,
  counter: (_cfg, step) => t('Round {0}', step.r + 1),
  stepCount: () => Infinity,
  step(_cfg, stations, i) {
    const m = i % stations.length
    return { k: 'work', m, r: Math.floor(i / stations.length), sec: ownTime(stations[m]) }
  }
}
