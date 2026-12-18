import { useMemo, useState, type ReactNode } from 'react'
import { useStore } from '../store/useStore.ts'
import {
  fmtDate,
  fmtVol,
  fmtDur,
  todayISO,
  DAYS,
  weekOrder,
  weekStartOf,
  weekDayOffset,
  MONTHS_LONG
} from '@forklift/core/format'
import { effectiveRoutineIds, workoutDay, sessionVolume } from '@forklift/core/history'
import { t, tn } from '@forklift/core/i18n'
import Icon from '../components/Icon.tsx'
import { activityDays } from '../lib/activities.ts'
import { pinState } from '@forklift/core/queue'
import { dayNoteOf, dayNoteLine } from '@forklift/core/day-notes'
import type { State, Workout } from '@forklift/core/model'
import { dayOverrideSheet } from './DayOverrideSheet.tsx'
import { dayWorkoutsSheet } from './DayWorkoutsSheet.tsx'
import { ui } from './shared.ts'

// The dot under a day: trained (moved), a note, a sport, missed, rescheduled or planned.
function dayDot(d: {
  ws: boolean
  moved: boolean
  note: boolean
  act: boolean
  missed: boolean
  ovr: boolean
  planned: boolean
}): string {
  const { ws, moved, note, act, missed, ovr, planned } = d
  return ws
    ? moved
      ? 'done moved'
      : 'done'
    : note
      ? 'noted'
      : act
        ? 'sport'
        : missed
          ? 'miss'
          : ovr && planned
            ? 'ovr'
            : planned
              ? 'plan'
              : ''
}

// One day of the month: its number and its dot; a tap opens the day.
function DayCell({
  st,
  iso,
  d,
  ws,
  actDays,
  today,
  close
}: {
  st: State
  iso: string
  d: number
  ws: Workout[] | undefined
  actDays: Set<string>
  today: string
  close: () => void
}) {
  // A fulfilled pin (a coach session pinned here and since done) reads as no override, as it does everywhere else.
  const planned = effectiveRoutineIds(st, iso).length > 0,
    ovr = st.dayPlan![iso] !== undefined && pinState(st, st.dayPlan![iso], todayISO(), iso) !== 'done'
  // A day off with a note on it (#261) shows the note's dot instead of the plan's, and its
  // note as the tooltip; tapping it opens the day sheet, where the note is.
  const note = !ws && dayNoteOf(st, iso)
  // A planned day gone by without a workout is missed, not still planned (Discord 11-04: it
  // looked like a day still to come).
  const missed = !ws && !note && planned && iso < today
  // A trained day that was moved keeps a hint of the orange (index.css .cal-d i.moved).
  const moved = !!ws && ovr && st.dayPlan![iso] !== 'rest'
  const act = !ws && actDays.has(iso)
  const dotCls = dayDot({ ws: !!ws, moved, note: !!note, act, missed, ovr, planned })
  return (
    <button
      className={
        'cal-d' +
        (ws ? ' has' : '') +
        (note ? ' noted' : '') +
        (missed ? ' missed' : '') +
        (iso === today ? ' today' : '')
      }
      title={note ? dayNoteLine(note, t) : undefined}
      aria-label={missed ? fmtDate(iso, true) + ': ' + t('Missed plan') : undefined}
      onClick={() => {
        if (!ws) {
          close()
          dayOverrideSheet(iso)
          return
        }
        close()
        dayWorkoutsSheet(iso, ws)
      }}
    >
      <span>{d}</span>
      <i className={dotCls} />
    </button>
  )
}

// What the dots mean, with a note's and a sport's only in a month that has one.
function Legend({ st, y, mo, actDays }: { st: State; y: number; mo: number; actDays: Set<string> }) {
  return (
    <div className="cal-legend">
      <span>
        <i style={{ background: 'var(--acc)' }} />
        {t('Trained')}
      </span>
      <span>
        <i style={{ background: 'var(--label-3)' }} />
        {t('Planned')}
      </span>
      <span>
        <i style={{ background: 'var(--orange)' }} />
        {t('Rescheduled')}
      </span>
      <span>
        <i className="miss" />
        {t('Missed plan')}
      </span>
      {Object.keys(st.dayNotes || {}).some(
        k => k.startsWith(y + '-' + String(mo + 1).padStart(2, '0')) && dayNoteOf(st, k)
      ) && (
        <span>
          <i style={{ background: 'var(--indigo)' }} />
          {t('Day note')}
        </span>
      )}
      {[...actDays].some(k => k.startsWith(y + '-' + String(mo + 1).padStart(2, '0'))) && (
        <span>
          <i style={{ background: 'var(--blue)' }} />
          {t('Sport')}
        </span>
      )}
    </div>
  )
}

function Calendar({ start, close }: { start?: string | null; close: () => void }) {
  const st = useStore(s => s.S)
  // Days with a run or a match (lib/activities.ts): a blue dot of their own.
  const actDays = useMemo(() => activityDays(st), [st.activities]) // eslint-disable-line react-hooks/exhaustive-deps
  const today = todayISO()
  // A day as 'YYYY-MM-DD' is read at local noon: new Date('2026-09-01') is UTC midnight, which is
  // still August west of UTC, so a tap on the 1st in Stats opened the month before (found by the
  // weekly run in America/Los_Angeles, .github/workflows/audit.yml).
  const [cur, setCur] = useState(() => {
    const d = start ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(start) ? start + 'T12:00:00' : start) : new Date()
    d.setDate(1)
    return d
  })
  const y = cur.getFullYear(),
    mo = cur.getMonth()
  const byDay: Record<string, Workout[]> = {}
  st.workouts.forEach(w => {
    const day = workoutDay(w)
    if (day) (byDay[day] = byDay[day] || []).push(w)
  })
  // Which column the 1st sits in, and therefore how many blanks come before it.
  const ws = weekStartOf(st)
  const startOffset = weekDayOffset(new Date(y, mo, 1).getDay(), ws)
  const daysIn = new Date(y, mo + 1, 0).getDate()
  const monthWs = st.workouts.filter(w => workoutDay(w)?.startsWith(y + '-' + String(mo + 1).padStart(2, '0')))
  const monthVol = monthWs.reduce((a, w) => a + sessionVolume(w, st), 0)
  const monthMs = monthWs.reduce((a, w) => a + Math.max(0, (w.end || w.start!) - w.start!), 0)
  const cells: ReactNode[] = []
  for (let i = 0; i < startOffset; i++) cells.push(<div key={'e' + i} />)
  for (let d = 1; d <= daysIn; d++) {
    const iso = y + '-' + String(mo + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0')
    cells.push(
      <DayCell key={d} st={st} iso={iso} d={d} ws={byDay[iso]} actDays={actDays} today={today} close={close} />
    )
  }
  return (
    <>
      <div className="row between" style={{ marginBottom: 2 }}>
        <button className="iconbtn" onClick={() => setCur(new Date(y, mo - 1, 1))} aria-label={t('Previous month')}>
          <Icon name="chevronLeft" />
        </button>
        <h3 style={{ margin: 0 }}>
          {t(MONTHS_LONG[mo])} {y}
        </h3>
        <button className="iconbtn" onClick={() => setCur(new Date(y, mo + 1, 1))} aria-label={t('Next month')}>
          <Icon name="chevronRight" />
        </button>
      </div>
      <div className="small muted" style={{ textAlign: 'center' }}>
        {monthWs.length
          ? `${tn('{0} workout', '{0} workouts', monthWs.length)} · ${fmtDur(monthMs)} · ${fmtVol(monthVol, st.unit)}`
          : t('No workouts this month')}
      </div>
      <div className="cal-grid">
        {weekOrder(ws).map(d => (
          <div key={'h' + d} className="cal-h">
            {t(DAYS[d])}
          </div>
        ))}
        {cells}
      </div>
      <Legend st={st} y={y} mo={mo} actDays={actDays} />
      <div className="small dim" style={{ textAlign: 'center', marginTop: 10 }}>
        {t('Tap a trained day for details · tap any other day to plan a session')}
      </div>
    </>
  )
}
export const calendarSheet = (start?: string | null) =>
  ui().openSheet(close => <Calendar start={start} close={close} />)
