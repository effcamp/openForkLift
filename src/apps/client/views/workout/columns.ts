// The number columns of an exercise's set rows: which field each edits, how it steps, and how its value
// is shown and stored. Rep work has weight and reps, a hold seconds and load, a carry metres and load,
// cardio minutes and speed (or distance).
import { t } from '@forklift/core/i18n'
import { EFFORT, effortOf, isBw, repStep } from '@forklift/core/history'
import { cleanNum } from '@forklift/core/format'
import { fromSpeed, speedUnitOf, toSpeed } from '@forklift/core/speed'
import { byDistance, distanceKmOf, distLabel, distUnitOf, fromDist, toDist } from '@forklift/core/distance'
import { cardioCol, clampIncline, clampLevel, INCLINE_STEP } from '@forklift/core/incline'
import { stepWeight, weightIncrement } from '@forklift/core/progression'
import { bellsIn, entryDbLoad, ownedWeightsFor, stepOwned } from '@forklift/core/dumbbells'
import type { ExCfg, Exercise, SetRow } from '@forklift/core/model'
import type { Col, Live, LiveEntry } from './types.ts'

export interface Columns {
  first: Col
  second: Col
  /** Effort for rep work, incline or resistance for cardio. */
  third: Col | null
  /** Cardio logged by distance instead of speed (#887). */
  byDistance: boolean
  /** A weight one step up or down, from the number on screen. */
  stepLoad: (w: unknown, step: number, dir: number) => number
}
/** An exercise of the session with its settings, as the columns read it. */
export interface ColumnsOf {
  S: Live
  entry: LiveEntry
  ex: Exercise
  cfg: ExCfg & { id: string }
  mode: string
}

// The weight column says what a dumbbell weight means when the exercise has said (#474): one bell or
// both together. A one-arm exercise holds one bell, so its plain heading is already true.
function loadHeading({ S, entry, cfg, mode }: ColumnsOf): string {
  if (mode !== 'cardio' && isBw(cfg)) return t('Added ({0})', S.unit)
  const bells = bellsIn(cfg) === 2 ? entryDbLoad(entry) : null
  if (bells === 'each') return t('Each ({0})', S.unit)
  return bells === 'total' ? t('Both ({0})', S.unit) : t('Weight ({0})', S.unit)
}

// The distance in km or mi, with the speed worked out from it and the minutes (core/distance.ts).
function distanceColumn(S: Live): Col {
  const unit = distUnitOf(S)
  return {
    f: 'km',
    step: unit === 'mi' ? 0.1 : 0.5,
    dec: true,
    hd: t('Distance ({0})', distLabel(unit)),
    get: (s: SetRow) => {
      const km = distanceKmOf(s)
      return km > 0 ? Math.round(km * 10000) / 10000 : Number(s?.km) === 0 ? 0 : undefined
    },
    view: v => toDist(v, unit),
    store: v => fromDist(v, unit)
  }
}

// Speed is stored in km/h and shown in the profile's unit (core/speed.ts).
function speedColumn(S: Live): Col {
  const unit = speedUnitOf(S)
  return {
    f: 'speed',
    step: 0.5,
    dec: true,
    hd: unit === 'mph' ? t('Speed (mph)') : t('Speed (km/h)'),
    view: v => toSpeed(v, unit),
    store: v => fromSpeed(v, unit)
  }
}

// The treadmill's incline (core/incline.ts), on the exercises that have one and on any whose rows
// already carry a grade; a bike, a rower or a cross trainer gets its resistance level instead. `opt`:
// a cleared field is no incline, and `store` keeps what is typed on the half percent up to 40.
function cardioThird({ ex, entry }: ColumnsOf): Col | null {
  const kind = cardioCol(ex, entry.sets)
  if (kind === 'incline')
    return { f: 'incline', step: INCLINE_STEP, dec: true, opt: true, hd: t('Incline (%)'), store: clampIncline }
  return kind === 'level' ? { f: 'level', step: 1, dec: false, opt: true, hd: t('Level'), store: clampLevel } : null
}

// RIR or RPE, whichever the profile logs. Opt-in, since it adds a third control to every row. It is no
// stepper from 0 but a colour-coded picker on its own scale (SetCells EffortCell).
function effortColumn(S: Live): Col | null {
  const kind = effortOf(S)
  if (kind === 'none') return null
  const scale = EFFORT[kind]
  return { f: scale.f, eff: scale.f, hd: t(scale.hd) }
}

function pickColumns(of: ColumnsOf, load: Col): Pick<Columns, 'first' | 'second' | 'third' | 'byDistance'> {
  const { S, entry, cfg, mode } = of
  if (mode === 'cardio') {
    const byDist = byDistance(S, entry.id)
    return {
      first: { f: 'min', step: 1, dec: false, hd: t('Duration (min)') },
      second: byDist ? distanceColumn(S) : speedColumn(S),
      third: cardioThird(of),
      byDistance: byDist
    }
  }
  const none = { third: null, byDistance: false }
  if (mode === 'time') return { first: { f: 'sec', step: 5, dec: false, hd: t('Seconds') }, second: load, ...none }
  if (mode === 'distance') return { first: { f: 'm', step: 5, dec: false, hd: t('Metres') }, second: load, ...none }
  return {
    first: load,
    // The total in every case, unilateral included: the stepper walks in twos there, so the number
    // you land on is one you can split evenly.
    second: { f: 'r', step: repStep(cfg), dec: false, hd: t('Reps') },
    third: mode === 'reps' ? effortColumn(S) : null,
    byDistance: false
  }
}

export function columnsOf(of: ColumnsOf): Columns {
  const { S, cfg, mode } = of
  const reps = mode === 'reps'
  const load: Col = { f: 'w', step: reps ? weightIncrement(cfg, S.unit) : 2.5, dec: true, hd: loadHeading(of) }
  // With the dumbbells you own listed (issue #376), + and − walk from bell to bell, 9, 11, 13, instead
  // of along the increment's grid; a machine's own stack (#688) the same way.
  const owned = reps ? ownedWeightsFor(S, cfg) : null
  return {
    ...pickColumns(of, load),
    stepLoad: (w, step, dir) => {
      // From the weight on screen: a stored 44.996 lb steps as the 45 it shows.
      const shown = cleanNum(w, step)
      return owned ? stepOwned(owned, shown, dir) : stepWeight(shown, step, dir)
    }
  }
}

/** A column's number as the row has it. Most are a field of their own; `get` works it out instead. */
export const valueOf = (col: Col, s: SetRow) => (col.get ? col.get(s) : s?.[col.f])
/** The stored number as it is shown: `view` converts it (cardio speed, stored in km/h). */
export const viewOf = (col: Col, value: unknown) =>
  col.view && value != null && value !== '' ? col.view(value as number) : value
