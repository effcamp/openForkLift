// Step by step, what a run asks for: get ready first, then whatever its mode says.
import { timedModeOf } from './modes/index.ts'
import type { RunCfg, Station, Step } from './types.ts'

export const PREP_SEC = 10

/** How many steps the run has (Infinity for AMRAP, which ends on its cap). */
export function stepCount(
  cfg: RunCfg | null | undefined,
  n: number,
  // A caller that only has the number of stations still gets the right count: stations without a
  // break between sides, which only a real one can carry.
  stations: readonly Partial<Station>[] = Array.from({ length: n }, () => ({}))
): number {
  const mode = timedModeOf(cfg)
  return cfg && mode && n ? 1 + mode.stepCount(cfg, stations) : 0
}

/**
 * Step `i` of the run: { k: 'prep' | 'work' | 'rest', m (station), r (round), sec (null: open),
 * round (a rest between rounds), warm (the run/walk warm-up) }. `stations` from stationsOf;
 * `cfg.roundRest` the group's rest between rounds. Null past the end.
 */
export function stepAt(
  cfg: RunCfg | null | undefined,
  list: readonly Station[] | null | undefined,
  i: number
): Step | null {
  const stations = list ?? []
  const mode = timedModeOf(cfg)
  if (!cfg || !mode || i < 0 || i >= stepCount(cfg, stations.length, stations)) return null
  return i === 0 ? { k: 'prep', m: 0, r: 0, sec: PREP_SEC } : mode.step(cfg, stations, i - 1)
}

/** The time cap in seconds of a mode that has one (AMRAP), else null. */
export const capOf = (cfg: RunCfg): number | null => timedModeOf(cfg)?.cap?.(cfg) ?? null

/** The next work step after step `i` (what "Up next" shows), or null. */
export function nextWorkAfter(
  cfg: RunCfg | null | undefined,
  stations: readonly Station[] | null | undefined,
  i: number
): Step | null {
  for (let k = i + 1; k < i + 4 + (stations?.length || 0) * 2; k++) {
    const s = stepAt(cfg, stations, k)
    if (!s) return null
    if (s.k === 'work') return s
  }
  return null
}

/** The whole run's length in seconds when every step is fixed (EMOM, intervals; AMRAP: its cap), else null. */
export function plannedLength(cfg: RunCfg | null | undefined, stations: readonly Station[]): number | null {
  if (!cfg) return null
  const cap = capOf(cfg)
  if (cap != null) return cap
  const total = stepCount(cfg, stations.length, stations)
  let sec = 0
  for (let i = 1; i < total; i++) {
    const s = stepAt(cfg, stations, i)
    if (s?.sec == null) return null
    sec += s.sec
  }
  return sec
}
