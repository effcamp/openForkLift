// The run/walk program (our own): intervals from a ladder, after a brisk walk to warm up. Three
// finished sessions on a level move it up one. Saved as intervals with `program: 'runwalk'`.
import { t } from '@forklift/core/i18n'
import { fmtDuration } from '../../duration.ts'
import { clampInt, readFields } from './fields.ts'
import { intervalCount, intervalStep } from './intervals.ts'
import type { CfgOf, ModeField, TimedMode } from '../types.ts'

/** The ladder: run seconds, walk seconds, repeats. */
export const RUNWALK = [
  { work: 60, rest: 90, rounds: 8 },
  { work: 90, rest: 90, rounds: 7 },
  { work: 120, rest: 90, rounds: 6 },
  { work: 180, rest: 90, rounds: 5 },
  { work: 300, rest: 120, rounds: 4 },
  { work: 480, rest: 120, rounds: 3 },
  { work: 600, rest: 120, rounds: 2 },
  { work: 900, rest: 120, rounds: 2 },
  { work: 1500, rest: 0, rounds: 1 },
  { work: 1800, rest: 0, rounds: 1 }
]
/** The warm-up walk, in seconds. */
export const RUNWALK_WARM = 300
/** Finished sessions on a level before the next one. */
export const RUNWALK_SESSIONS = 3

const FIELDS = {
  level: { title: 'Level', icon: 'figureRun', min: 1, max: RUNWALK.length, fallback: 1 }
} satisfies Record<string, ModeField>

function clean(raw: Readonly<Record<string, unknown>>): CfgOf<'intervals'> {
  const { level } = readFields(FIELDS, raw)
  const n = clampInt(raw.n, { min: 0, max: RUNWALK_SESSIONS - 1, fallback: 0 })
  return {
    mode: 'intervals',
    program: 'runwalk',
    level,
    n,
    ...(RUNWALK[level - 1] ?? { work: 0, rest: 0, rounds: 1 })
  }
}

export const runwalk: TimedMode<CfgOf<'intervals'>> = {
  id: 'runwalk',
  name: 'Run/walk program',
  hint: 'Run a bit, walk a bit, run a little more each level. Three finished runs move you up.',
  start: { mode: 'intervals', program: 'runwalk', level: 1 },
  clean,
  fields: FIELDS,
  note: cfg => ({
    title: t('Run {0}, walk {1}, {2} times', fmtDuration(cfg.work), fmtDuration(cfg.rest), cfg.rounds),
    subtitle: t('After a {0} warm-up walk.', fmtDuration(RUNWALK_WARM))
  }),
  plan: cfg => t('Level {0} of {1}', cfg.level, RUNWALK.length),
  rowsPerStation: cfg => cfg.rounds,
  ownTimes: false,
  scoring: 'clock',
  // Treadmill running, as an empty routine on this program starts with a run.
  startsWith: '0685',
  stepCount: (cfg, stations) => 1 + intervalCount(cfg, stations.length),
  step: (cfg, stations, i) =>
    i === 0 ? { k: 'rest', m: 0, r: 0, sec: RUNWALK_WARM, warm: true } : intervalStep(cfg, stations, i - 1),
  advance(cfg) {
    const n = (cfg.n ?? 0) + 1
    if (n < RUNWALK_SESSIONS) return { ...cfg, n }
    return clean({ level: Math.min(RUNWALK.length, (cfg.level ?? 1) + 1), n: 0 })
  }
}
