// What was trained, at the top of Lift's Schedule (issue #369): the last two weeks, opening to the
// month, with a dot per workout in its routine's colour. A trained day opens its workout, and the
// row at the end the whole history.
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.ts'
import { useWorkouts } from '../store/gym-records.ts'
import {
  DAYS,
  MONTHS_LONG,
  fmtDate,
  fmtDaysAgo,
  fmtNum,
  todayISO,
  weekDayOffset,
  weekOrder,
  weekStartOf
} from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import { weekdayOf } from '@forklift/core/time'
import { dayWorkoutsSheet } from '../sheets.tsx'
import {
  OTHER_DOT,
  addMonths,
  dotOf,
  keyRoutines,
  lastDone,
  monthDays,
  routineDots,
  twoWeeks,
  workoutsByDay
} from '../lib/lift-calendar.ts'
import Icon from './Icon.tsx'

const MAX_DOTS = 3

export default function LiftCalendar() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const workouts = useWorkouts()
  const byDay = useMemo(() => workoutsByDay(workouts), [workouts])
  const last = useMemo(() => lastDone(byDay), [byDay])
  // null: the two weeks
  const [month, setMonth] = useState<string | null>(null)
  if (!byDay.size) return null

  const today = todayISO()
  const thisMonth = today.slice(0, 7)
  const firstMonth = [...byDay.keys()].reduce((a, b) => (b < a ? b : a)).slice(0, 7)
  const ws = weekStartOf(S)
  const days = month ? monthDays(month) : twoWeeks(today, ws)
  const blanks = weekDayOffset(weekdayOf(days[0] ?? today), ws)
  const shown = days.flatMap(d => byDay.get(d) ?? [])
  const dots = routineDots(S)
  const key = keyRoutines(S, dots, shown)
  const title = month ? `${t(MONTHS_LONG[Number(month.slice(5)) - 1] ?? '')} ${month.slice(0, 4)}` : t('Last two weeks')

  return (
    <section className="card lift-cal" aria-label={t('Workout history')}>
      <div className="row between">
        <div className="lift-cal-t" aria-live="polite">
          {title}
        </div>
        <div className="row lift-cal-nav">
          {month && (
            <>
              <button
                type="button"
                className="iconbtn"
                aria-label={t('Previous month')}
                disabled={month <= firstMonth}
                onClick={() => setMonth(addMonths(month, -1))}
              >
                <Icon name="chevronLeft" />
              </button>
              <button
                type="button"
                className="iconbtn"
                aria-label={t('Next month')}
                disabled={month >= thisMonth}
                onClick={() => setMonth(addMonths(month, 1))}
              >
                <Icon name="chevronRight" />
              </button>
            </>
          )}
          <button
            type="button"
            className="iconbtn"
            aria-expanded={!!month}
            aria-label={month ? t('Show two weeks') : t('Show the month')}
            onClick={() => setMonth(month ? null : thisMonth)}
          >
            <Icon name={month ? 'chevronUp' : 'chevronDown'} />
          </button>
        </div>
      </div>
      <div className="cal-grid">
        {weekOrder(ws).map(d => (
          <div key={d} className="cal-h" aria-hidden="true">
            {t(DAYS[d] ?? '')}
          </div>
        ))}
        {Array.from({ length: blanks }, (_, i) => (
          <div key={i} />
        ))}
        {days.map(day => {
          const list = byDay.get(day) ?? []
          return (
            <button
              key={day}
              type="button"
              className={'cal-d' + (day === today ? ' today' : '') + (day > today ? ' later' : '')}
              disabled={!list.length}
              aria-label={[fmtDate(day, true), ...list.map(w => w.name)].join(', ')}
              aria-current={day === today ? 'date' : undefined}
              onClick={() => dayWorkoutsSheet(day, list)}
            >
              <span>{Number(day.slice(8))}</span>
              <span className="cal-marks" aria-hidden="true">
                {list.slice(0, MAX_DOTS).map(w => (
                  <i key={w.id} style={{ background: dotOf(w, dots) }} />
                ))}
              </span>
            </button>
          )
        })}
      </div>
      <ul className="lift-cal-key">
        {key.map(r => (
          <li key={r.id}>
            <i style={{ background: dots.get(r.id) }} aria-hidden="true" />
            <span className="lift-cal-n">{r.name}</span>
            <span className="dim">{last.has(r.id) ? fmtDaysAgo(last.get(r.id) ?? today) : t('Not yet')}</span>
          </li>
        ))}
        {shown.some(w => dotOf(w, dots) === OTHER_DOT) && (
          <li>
            <i style={{ background: OTHER_DOT }} aria-hidden="true" />
            <span className="lift-cal-n">{t('Other workouts')}</span>
          </li>
        )}
      </ul>
      <button type="button" className="lift-cal-all" onClick={() => void nav('/history', { state: { from: '/plan' } })}>
        <Icon name="history" />
        <span className="grow">{t('All workouts')}</span>
        <span className="dim">{fmtNum(workouts.length)}</span>
        <Icon name="chevronRight" className="chev" />
      </button>
    </section>
  )
}
