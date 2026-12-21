// An interval every `every` seconds, `count` of them. Interval n is station n mod the number of
// stations, so one exercise and an alternating EMOM are the same thing. Whatever is left of the
// interval after Done is the rest. No drift: interval n starts at start + n × every.
import { t } from '@forklift/core/i18n'
import { EVERY_TIMES, fmtStopwatch } from '../../duration.ts'
import { readFields } from './fields.ts'
import type { CfgOf, ModeField, TimedMode } from '../types.ts'

const FIELDS = {
  every: { title: 'A new interval every', icon: 'stopwatch', min: 10, max: 600, fallback: 60, times: EVERY_TIMES },
  count: { title: 'Intervals', icon: 'repeat', min: 1, max: 99, fallback: 10 }
} satisfies Record<string, ModeField>

export const emom: TimedMode<CfgOf<'emom'>> = {
  id: 'emom',
  name: 'EMOM',
  hint: 'A new interval every minute on the minute. Finish early, rest the rest.',
  start: { mode: 'emom' },
  clean: raw => ({ mode: 'emom', ...readFields(FIELDS, raw) }),
  fields: FIELDS,
  plan: cfg => t('every {0}, {1} times', fmtStopwatch(cfg.every), cfg.count),
  rowsPerStation: (cfg, stations) => Math.ceil(cfg.count / stations),
  ownTimes: false,
  scoring: 'clock',
  counter: (cfg, step, stations) =>
    t('Interval {0} of {1}', Math.min(step.r * stations + step.m + 1, cfg.count), cfg.count),
  stepCount: cfg => cfg.count,
  step: (cfg, stations, i) => ({
    k: 'work',
    m: i % stations.length,
    r: Math.floor(i / stations.length),
    sec: cfg.every,
    emom: true
  })
}
