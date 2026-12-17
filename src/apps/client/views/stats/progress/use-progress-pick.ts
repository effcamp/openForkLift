import { useMemo, useState } from 'react'
import { rangeStart } from '../common.ts'

export type ProgressPick = ReturnType<typeof useProgressPick>

/** What the Exercise progress card shows. Kept by the page, so folding the card does not lose it. */
export function useProgressPick() {
  const [exId, setExId] = useState<string | null>(null)
  const [metric, setMetric] = useState('top')
  // What the Body weight view measures the lift by: 'e1rm' (default) or the heaviest set.
  const [relBasis, setRelBasis] = useState('e1rm')
  // Exercise progress over a date range (issue #511), All by default. Only the chart follows it:
  // "Best:" and the recent sessions under it stay all-time.
  const [range, setRange] = useState(0)
  const from = useMemo(() => rangeStart(range), [range])
  const pickMetric = (v: string) => {
    if (v.startsWith('bw-')) {
      setRelBasis(v.slice(3))
      setMetric('bodyweight')
    } else setMetric(v)
  }
  return { exId, setExId, metric, pickMetric, relBasis, range, setRange, from }
}
