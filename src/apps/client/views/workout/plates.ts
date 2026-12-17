// Plate loading, per set row (core/plates.ts): which plates make THIS row's weight, from the plates you
// own. Only rep work has a weight to load, and a saved workout being corrected (#203) has nothing left
// to load, so its rows stay bare.
import { t } from '@forklift/core/i18n'
import { usesBar } from '@forklift/core/bar'
import { fmtNum, fmtPlate } from '@forklift/core/format'
import {
  baseWeightFor,
  loadKindFor,
  plateDelta,
  platesFor,
  rowLoad,
  sameLoad,
  type RowLoad
} from '@forklift/core/plates'
import { dropsOf, isSideSet } from '@forklift/core/workout-model'
import { plateText } from '../../lib/plate-text.ts'
import type { ExCfg, Exercise } from '@forklift/core/model'
import type { Live, LiveEntry } from './types.ts'

export interface Loading {
  /** 'pairs' splits what is beyond the bar per side, 'single' is one stack (a belt, a sled). */
  kind: ReturnType<typeof loadKindFor>
  /** The bar, or a machine's own weight. */
  base: number
  /** A real bar. A plate-loaded machine set to per side with its own weight is not a "Bar 50 lb". */
  bar: boolean
  unit: string | undefined
  /** The rows and their drops in the order the bar sees them, keyed `i` for a set and `i:dN` for its
   *  N-th drop. A rest-pause burst keeps the set's weight, so it is not in here. */
  seq: { key: string; load: RowLoad | null }[]
}

export function loadingOf(
  S: Live,
  entry: LiveEntry,
  ex: Exercise,
  cfg: ExCfg & { id: string },
  { perSide, on }: { perSide: boolean; on: boolean }
): Loading {
  const kind = on ? loadKindFor(S, cfg) : 'none'
  const base = baseWeightFor(S, entry.id)
  const loading: Loading = { kind, base, bar: usesBar(ex), unit: S.unit, seq: [] }
  if (kind === 'none') return loading
  const own = platesFor(S, entry.id)
  entry.sets.forEach((s, i) => {
    // A unilateral row logs each side's own weight; a bar is the same bar for both legs, so the line
    // uses the sides' weight while they agree (or only one has a number yet) and stays away once they differ.
    const [L, R] = perSide && isSideSet(s) ? [s.sides.L?.w || 0, s.sides.R?.w || 0] : [s.w, 0]
    if (L && R && L !== R) return
    const w = perSide && isSideSet(s) ? L || R : L
    loading.seq.push({ key: String(i), load: rowLoad(kind, w, base, own) })
    dropsOf(s).forEach((d, di) => loading.seq.push({ key: `${i}:d${di}`, load: rowLoad(kind, d.w, base, own) }))
  })
  return loading
}

/** The loading in a word, for the exercise's menu: "Bar 20 kg". */
export function loadingSummary({ kind, base, bar, unit }: Loading): string {
  if (kind === 'none') return t('Off')
  if (kind === 'single') return t('Single stack')
  if (!bar) return t('Per side')
  return base > 0 ? t('Bar {0}', fmtNum(base) + ' ' + unit) : t('No bar')
}

export interface PlateLine {
  text: string
  /** What your plates cannot make up: "2.5 kg short". */
  short: string | null
  /** What to strip and what to add since the last loaded row: "−20 +10". */
  moves: string[]
}
/**
 * The line under a set row or a drop: on the first loaded row and whenever the stack changes from the
 * loaded row before it, so a run of equal weights shows its plates once.
 */
export function plateLineAt({ seq, base, bar, unit }: Loading, key: string): PlateLine | null {
  const at = seq.findIndex(x => x.key === key)
  const load = seq[at]?.load
  if (!load) return null
  const prev = seq
    .slice(0, at)
    .filter(x => x.load)
    .at(-1)?.load
  if (prev && sameLoad(prev, load)) return null
  const d = prev ? plateDelta(prev.plates, load.plates) : { strip: [], add: [] }
  return {
    text: plateText(load, { unit, base, first: !prev, bar }),
    short: load.missing > 0 ? t('{0} short', fmtPlate(load.missing) + ' ' + unit) : null,
    moves: [...d.strip.map(w => '−' + fmtPlate(w)), ...d.add.map(w => '+' + fmtPlate(w))]
  }
}
