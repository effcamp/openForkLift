// Minutes in the heart rate zones over time, as stacked bars (issue #603): a bar for each week or month, the lowest zone
// at the bottom. One chart for each part of the day, all on the same scale, so that lifting is never read together with
// the rest. With `onPick` a bar is a button, as wide and as high as its place.
import type { CSSProperties } from 'react'
import { HEART_ZONES, totalOf, type HeartPart } from '@forklift/core/heart-zones'
import { t } from '@forklift/core/i18n'
import { minutesText, zoneColor, zonesText, type ShownPeriod } from '../lib/heart-zones.ts'
import './zone-bars.css'

/** The highest bar of all the parts, for one scale. */
export const topOf = (periods: readonly ShownPeriod[]): number =>
  Math.max(10, ...periods.flatMap(p => Object.values(p.minutes).map(totalOf)))
/** Less than half of it was measured: its bars say little. */
export const isThin = (p: ShownPeriod): boolean => !p.unread && p.measured < p.possible / 2

// Times that read well: these minutes, then whole hours.
const LINES = [10, 20, 30, 60, 120, 180, 300, 600, 900, 1200, 1800, 3000, 6000]

export default function ZoneBars({
  periods,
  part,
  top,
  picked,
  onPick,
  name,
  ariaLabel
}: {
  periods: readonly ShownPeriod[]
  part: HeartPart
  top: number
  picked?: string
  onPick?: (from: string) => void
  /** What a period is called. */
  name: (p: ShownPeriod) => string
  ariaLabel: string
}) {
  const line = LINES.findLast(v => v <= top)
  return (
    <div className={'zbars' + (onPick ? '' : ' still')} role={onPick ? 'group' : 'img'} aria-label={ariaLabel}>
      {onPick && line && (
        <span className="zbars-line" style={{ '--h': line / top } as CSSProperties} aria-hidden="true">
          <i>{minutesText(line)}</i>
        </span>
      )}
      {periods.map(p => {
        const minutes = p.minutes[part]
        const stack = (
          <span className={'zbar' + (isThin(p) ? ' thin' : '')}>
            {HEART_ZONES.map((zone, i) =>
              minutes[i] ? (
                <i
                  key={zone}
                  style={{ '--h': (minutes[i] ?? 0) / top, background: zoneColor(zone) } as CSSProperties}
                />
              ) : null
            )}
          </span>
        )
        if (!onPick)
          return (
            <span className="zbar-slot" key={p.from}>
              {stack}
            </span>
          )
        const said = p.unread
          ? t('Not read yet')
          : p.measured
            ? zonesText(minutes) || t('0 min')
            : t('Nothing measured')
        return (
          <button
            type="button"
            className="zbar-slot"
            key={p.from}
            aria-pressed={p.from === picked}
            aria-label={`${name(p)}: ${said}`}
            onClick={() => onPick(p.from)}
          >
            {stack}
          </button>
        )
      })}
    </div>
  )
}
