// MOCKUP ONLY (Lift history and the Start button, issue #336): never merged as it is.
import { useState, type CSSProperties, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { DAYS, MONTHS_LONG, fmtDaysAgo, todayISO, weekDayOffset, weekOrder, weekStartOf } from '@forklift/core/format'
import { effectiveRoutineIds, effectiveRoutines } from '@forklift/core/history'
import type { Workout } from '@forklift/core/model'
import { bwSheet, workoutDetailSheet } from '../sheets.tsx'
import { startOrPreview, startPickerSheet } from './StartSheets.tsx'
import Elapsed from './Elapsed.tsx'
import Icon from './Icon.tsx'

export const mock = () => localStorage.getItem('mock') ?? ''
const TINTS = ['var(--acc)', 'var(--blue)', 'var(--green)', 'var(--orange)', 'var(--indigo)']
const pad = (n: number) => String(n).padStart(2, '0')
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export function LiftHistory() {
  const S = useStore(s => s.S)
  const weeksOnly = mock().includes('cal-weeks')
  const [open, setOpen] = useState(!weeksOnly)
  const [back, setBack] = useState(0)
  const now = new Date()
  const ws = weekStartOf(S)
  const first = new Date(now.getFullYear(), now.getMonth() - back, 1, 12)
  const tint = (id?: string | null) => TINTS[Math.max(0, S.routines.findIndex(r => r.id === id)) % TINTS.length]
  const on = (d: string) => S.workouts.filter((w: Workout) => w.d === d)
  const cell = (d: Date) => {
    const day = iso(d)
    const list = on(day)
    return (
      <button
        key={day}
        type="button"
        className={'cal-d' + (day === todayISO() ? ' today' : '') + (day > todayISO() ? ' lh-later' : '')}
        onClick={() => list[0] && workoutDetailSheet(list[0])}
      >
        <span>{d.getDate()}</span>
        <span className="cal-marks">
          {list.map(w => (
            <i key={w.id} style={{ background: tint(w.routineId) }} />
          ))}
        </span>
      </button>
    )
  }
  const cells: ReactNode[] = []
  if (open) {
    for (let i = 0; i < weekDayOffset(first.getDay(), ws); i++) cells.push(<div key={'e' + i} />)
    const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
    for (let i = 1; i <= days; i++) cells.push(cell(new Date(first.getFullYear(), first.getMonth(), i, 12)))
  } else {
    const from = new Date(now)
    from.setDate(now.getDate() - weekDayOffset(now.getDay(), ws) - 7)
    for (let i = 0; i < 14; i++) {
      const d = new Date(from)
      d.setDate(from.getDate() + i)
      cells.push(cell(d))
    }
  }
  return (
    <div className="card lh">
      <div className="row between">
        <div className="lh-t">{open ? `${MONTHS_LONG[first.getMonth()]} ${first.getFullYear()}` : 'Last two weeks'}</div>
        <div className="row" style={{ gap: 4 }}>
          {open && (
            <>
              <button type="button" className="iconbtn" aria-label="Previous month" onClick={() => setBack(b => b + 1)}>
                <Icon name="chevronLeft" />
              </button>
              <button type="button" className="iconbtn" aria-label="Next month" disabled={!back} onClick={() => setBack(b => b - 1)}>
                <Icon name="chevronRight" />
              </button>
            </>
          )}
          {weeksOnly && (
            <button type="button" className="iconbtn" aria-label={open ? 'Show two weeks' : 'Show the month'} onClick={() => setOpen(o => !o)}>
              <Icon name={open ? 'chevronUp' : 'chevronDown'} />
            </button>
          )}
        </div>
      </div>
      <div className="cal-grid">
        {weekOrder(ws).map(d => (
          <div key={d} className="cal-h">
            {DAYS[d]}
          </div>
        ))}
        {cells}
      </div>
      <div className="lh-key">
        {S.routines.map(r => {
          const last = S.workouts.filter((w: Workout) => w.routineId === r.id).at(-1)
          return (
            <span key={r.id}>
              <i style={{ background: tint(r.id) }} />
              {r.name}
              <span className="dim">{last ? fmtDaysAgo(last.d) : 'not yet'}</span>
            </span>
          )
        })}
      </div>
    </div>
  )
}

export function StartFab() {
  const nav = useNavigate()
  const { pathname } = useLocation()
  const S = useStore(s => s.S)
  const open = useUI(s => s.sheets.some(x => x.kind === 'dial'))
  if (pathname !== '/home' && pathname !== '/plan') return null
  if (S.active) return null
  const name = effectiveRoutines(S, todayISO()).map(r => r.name).join(' + ')
  const start = { icon: 'play', label: name ? `Start ${name}` : 'Start a workout', acc: true, run: () => (name ? startOrPreview(effectiveRoutineIds(S, todayISO())) : startPickerSheet()) }
  const other = { icon: 'swap', label: 'Another workout', run: startPickerSheet }
  const ways: { icon: string; label: string; acc?: boolean; run: () => void }[] =
    pathname === '/home'
      ? [
          { icon: 'scale', label: 'Weigh in', run: () => bwSheet() },
          { icon: 'apple', label: 'Log food', run: () => void nav('/food/add') },
          other,
          start
        ]
      : [other, start]
  const show = () =>
    useUI.getState().openSheet(
      (close: () => void) => (
        <>
          {ways.map((w, i) => (
            <button key={w.icon} type="button" className={'dial-way' + (w.acc ? ' lead' : '')} style={{ '--i': ways.length - 1 - i } as CSSProperties} onClick={() => { close(); w.run() }}>
              <Icon name={w.icon} />
              <span>{w.label}</span>
            </button>
          ))}
          <button type="button" className="fab open" aria-label="Close" onClick={close}>
            <Icon name="plus" />
          </button>
        </>
      ),
      { kind: 'dial', label: 'Start' }
    )
  return (
    <button type="button" id="food-fab" className="fab" aria-label="Start or add" aria-expanded={open} onClick={show}>
      <Icon name="plus" />
    </button>
  )
}

export function RunningBar() {
  const nav = useNavigate()
  const { pathname } = useLocation()
  const a = useStore(s => s.S.active)
  if (!a || pathname === '/workout') return null
  return (
    <button type="button" className="runbar" onClick={() => void nav('/workout')}>
      <span className="runbar-dot" />
      <span className="grow">{a.name}</span>
      <Elapsed start={a.start ?? 0} pausedAt={a.pausedAt} />
      <Icon name="chevronRight" />
    </button>
  )
}
