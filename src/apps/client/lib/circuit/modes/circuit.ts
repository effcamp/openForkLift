// Rounds over the stations. A reps station ends when you tap Done, a timed one by itself; an
// optional rest between stations (`gap`) and the group's rest between rounds.
import { tn } from '@forklift/core/i18n'
import { INTERVAL_TIMES } from '../../duration.ts'
import { ownTime, readFields } from './fields.ts'
import type { CfgOf, ModeField, Station, TimedMode } from '../types.ts'

const FIELDS = {
  rounds: { title: 'Rounds', icon: 'repeat', min: 1, max: 50, fallback: 3 },
  gap: { title: 'Rest between stations', icon: 'timer', min: 0, max: 300, fallback: 0, times: INTERVAL_TIMES }
} satisfies Record<string, ModeField>

/**
 * One circuit round as the steps it really is: each station's work, the gap after it (or the break
 * between the sides of a hold, #1394), and the round rest at the end when the group has one.
 */
type Segment = { k: 'work' | 'rest'; m: number; sec?: number; side?: true; round?: true }
function roundSegments(cfg: CfgOf<'circuit'>, stations: readonly Partial<Station>[]): Segment[] {
  const segs: Segment[] = []
  stations.forEach((s, m) => {
    segs.push({ k: 'work', m })
    // A side rest that is set at all wins over the station gap, zero included (#1394).
    if (s.afterRest != null) {
      if (s.afterRest > 0) segs.push({ k: 'rest', m, sec: s.afterRest, side: true })
    } else if (cfg.gap > 0 && m < stations.length - 1) segs.push({ k: 'rest', m, sec: cfg.gap })
  })
  if ((cfg.roundRest ?? 0) > 0) segs.push({ k: 'rest', m: 0, sec: cfg.roundRest, round: true })
  return segs
}

export const circuit: TimedMode<CfgOf<'circuit'>> = {
  id: 'circuit',
  name: 'Circuit',
  hint: 'Rounds over your stations. Tap Done, move on, repeat.',
  start: { mode: 'circuit', rounds: 3, gap: 15 },
  clean: raw => ({ mode: 'circuit', ...readFields(FIELDS, raw) }),
  fields: FIELDS,
  roundRest: true,
  plan: cfg => tn('{0} round', '{0} rounds', cfg.rounds),
  rowsPerStation: cfg => cfg.rounds,
  ownTimes: true,
  scoring: 'rounds',
  // The round rest is in every round but the last one.
  stepCount: (cfg, stations) => cfg.rounds * roundSegments(cfg, stations).length - ((cfg.roundRest ?? 0) > 0 ? 1 : 0),
  step(cfg, stations, i) {
    const segs = roundSegments(cfg, stations)
    const r = Math.floor(i / segs.length)
    const seg = segs[i % segs.length] ?? { k: 'rest', m: 0 }
    if (seg.k === 'work') {
      const s = stations[seg.m]
      return { k: 'work', m: seg.m, r, sec: ownTime(s), ...(s?.side ? { side: s.side } : {}) }
    }
    return seg.round
      ? { k: 'rest', m: seg.m, r: r + 1, sec: seg.sec ?? null, round: true }
      : { k: 'rest', m: seg.m, r, sec: seg.sec ?? null, ...(seg.side ? { side: true } : {}) }
  }
}
