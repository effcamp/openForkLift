import type { CSSProperties } from 'react'
import { setLabel } from '@forklift/core/history'
import { fmtNum, fmtDate } from '@forklift/core/format'
import { exerciseHistorySheet } from '../../../sheets.tsx'
import { tappable } from '../../../lib/use-sheet-keyboard.ts'
import { displayScale, scaleName, toScale, rirOf } from '../../../lib/effort.ts'
import { isOn } from '@forklift/core/modules'
import type { SetRow } from '@forklift/core/model'
import { type ExPoint, type Lift, topSetOf } from './lift.ts'

const unrated = <T extends Pick<SetRow, 'rir' | 'rpe'>>(s: T) => ({ ...s, rir: undefined, rpe: undefined })
/** A set without its effort, which has a tag of its own beside it. */
const strip = (s: SetRow) => ({
  ...unrated(s),
  sides: s.sides ? { L: unrated(s.sides.L), R: unrated(s.sides.R) } : s.sides
})

/** The table under the chart: one row a day, its top set, effort as a small tag beside it
    instead of "(RIR 3)" after every set (it wrapped on every row). The whole session is a tap
    away in the exercise's history sheet. */
export function RecentDays({ lift, points }: { lift: Lift; points: ExPoint[] }) {
  const { S, id, speedUnit } = lift
  const effortOn = isOn(S, 'effort')
  const kind = displayScale(S)
  const hd = scaleName(kind)
  return (
    <div className="ex-days" data-ex-days>
      {points
        .slice(-5)
        .reverse()
        .map((p, i) => {
          const top = topSetOf(lift, p.sets)
          const rir = top && effortOn ? rirOf(top) : null
          return (
            <div key={i} className="ex-day" {...tappable(() => exerciseHistorySheet(id))}>
              <span className="ex-day-d">{fmtDate(p.d, true)}</span>
              <span className="ex-day-s">{top ? setLabel(id, strip(top), p.target, speedUnit) : ''}</span>
              <span className="ex-day-e">
                {rir != null && (
                  <span className="ex-eff" style={{ '--m': 1 - Math.min(4, Math.max(0, rir)) / 4 } as CSSProperties}>
                    {hd} {fmtNum(toScale(kind, rir))}
                  </span>
                )}
              </span>
            </div>
          )
        })}
    </div>
  )
}
