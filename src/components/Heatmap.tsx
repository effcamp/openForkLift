'use client'
// openGym's activity heatmap (frontend/src/components/Heatmap.jsx), the same grid of 53 weeks
// and the same accent ramp, shaded here by how close each day came to the chosen goal. A day
// with food but no target for that goal shows as logged (lowest step). Tap a day to open it.
import { useEffect, useRef } from 'react'
import { addDays, localISO } from '@/lib/client/format'

export interface HeatDay {
  date: string
  value?: number
  goal?: number
  logged: boolean
}

export function heatLevel(d: HeatDay | undefined): number {
  if (!d || (!d.logged && !d.value)) return 0
  if (!d.goal || d.value === undefined) return 1
  const r = d.value / d.goal
  return r >= 0.95 ? 4 : r >= 0.75 ? 3 : r >= 0.5 ? 2 : 1
}

/** Well past a limit-type goal (energy, fat, sugar): not "goal reached" but its own colour. */
export const isOver = (d: HeatDay | undefined) => !!d?.goal && d.value !== undefined && d.value / d.goal > 1.15

export function Heatmap({
  days,
  onDay,
  monthName,
  dayName,
  title,
  less,
  more,
  overIsBad,
  overLabel,
}: {
  days: HeatDay[]
  onDay?: (iso: string) => void
  monthName: (m: number) => string
  dayName: (dow: number) => string
  title: (d: HeatDay) => string
  less: string
  more: string
  /** for goals that are a ceiling: days far above them get the "over" colour */
  overIsBad?: boolean
  overLabel?: string
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    // A month name that starts left of the visible edge would show as "ay" for May: hide the cut ones.
    const clip = () => {
      const left = wrap.getBoundingClientRect().left - 0.5
      wrap.querySelectorAll<HTMLElement>('.hm-months span').forEach((s) => {
        if (s.textContent) s.style.visibility = s.getBoundingClientRect().left < left ? 'hidden' : ''
      })
    }
    wrap.scrollLeft = wrap.scrollWidth
    clip()
    wrap.addEventListener('scroll', clip, { passive: true })
    window.addEventListener('resize', clip)
    return () => {
      wrap.removeEventListener('scroll', clip)
      window.removeEventListener('resize', clip)
    }
  }, [])
  const by = new Map(days.map((d) => [d.date, d]))
  const today = localISO()
  const dow = (iso: string) => (new Date(iso + 'T12:00:00Z').getUTCDay() + 6) % 7 // Monday first
  const end = addDays(today, -dow(today))
  const start = addDays(end, -52 * 7)
  const months: React.ReactNode[] = []
  const cols: React.ReactNode[] = []
  let lastMonth = -1
  for (let wk = 0; wk <= 52; wk++) {
    const colStart = addDays(start, wk * 7)
    const mo = Number(colStart.slice(5, 7)) - 1
    const dom = Number(colStart.slice(8))
    months.push(<span key={wk}>{mo !== lastMonth && dom <= 7 && wk < 52 ? monthName(mo) : ''}</span>)
    if (dom <= 7) lastMonth = mo
    const cells: React.ReactNode[] = []
    for (let d = 0; d < 7; d++) {
      const iso = addDays(colStart, d)
      const day = by.get(iso)
      const lvl = heatLevel(day)
      const cls = 'hm-c l' + lvl + (overIsBad && isOver(day) ? ' over' : '') + (iso === today ? ' today' : '') + (iso > today ? ' future' : '')
      cells.push(
        lvl && onDay ? (
          <button key={d} className={cls} title={day ? title(day) : iso} aria-label={day ? title(day) : iso} onClick={() => onDay(iso)} />
        ) : (
          <div key={d} className={cls} title={day ? title(day) : iso} />
        ),
      )
    }
    cols.push(<div key={wk} className="hm-col">{cells}</div>)
  }
  return (
    <>
      <div className="hm-wrap" ref={wrapRef}>
        <div className="hm-months" style={{ marginInlineStart: 30 }}>{months}</div>
        <div className="hm-body">
          <div className="hm-days">{[0, 1, 2, 3, 4, 5, 6].map((i) => <span key={i}>{i % 2 === 0 ? dayName(i) : ''}</span>)}</div>
          <div className="hm-grid">{cols}</div>
        </div>
      </div>
      <div className="hm-legend">{less} <div className="hm-c l0" /><div className="hm-c l1" /><div className="hm-c l2" /><div className="hm-c l3" /><div className="hm-c l4" /> {more}{overIsBad && overLabel && <><div className="hm-c over ms-3" /> {overLabel}</>}</div>
    </>
  )
}
