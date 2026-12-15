import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.ts'
import { useWorkouts } from '../store/gym-records.ts'
import { t, tn } from '@forklift/core/i18n'
import { WorkoutRow, DayNoteRow, workoutDetailSheet, logPastWorkoutSheet } from '../sheets.tsx'
import { Button } from '../components/ui.tsx'
import Icon from '../components/Icon.tsx'
import EmptyState from '../components/EmptyState.tsx'
import { dayNoteOf } from '@forklift/core/day-notes'
import { todayISO } from '@forklift/core/format'
import { activitiesOf } from '../lib/activities.ts'
import { ActivityRow } from '../components/ActivitySheet.tsx'
import type { State, Workout } from '@forklift/core/model'

type DayNote = NonNullable<ReturnType<typeof dayNoteOf>>
type Activity = ReturnType<typeof activitiesOf>[number]
/** One row of the history: a workout, a day's note or an activity, on its day. */
export type HistoryRow =
  | { d: string; w: Workout; note?: undefined; act?: undefined }
  | { d: string; note: DayNote; w?: undefined; act?: undefined }
  | { d: string; act: Activity; w?: undefined; note?: undefined }

// Newest first: every workout, and in between them every day you left a note on, trained or not
// (one day note: the note is about the day). An activity (a run, a match: lib/activities.ts) is
// always its own row. Notes on days still to come wait until their day is here.
export function historyRows(S: State, today: string = todayISO()): HistoryRow[] {
  const notes = Object.keys(S.dayNotes || {})
    .filter(d => d <= today)
    .flatMap(d => {
      const note = dayNoteOf(S, d)
      return note ? [{ d, note }] : []
    })
  const rows: HistoryRow[] = [
    ...(S.workouts || []).map(w => ({ d: w.d, w })),
    ...notes,
    ...activitiesOf(S).map(a => ({ d: a.d, act: a }))
  ]
  // Stable, so workouts keep the order they are stored in (by day, then start) within a day.
  return rows
    .map((r, i) => [r, i] as const)
    .sort((a, b) => (a[0].d < b[0].d ? 1 : a[0].d > b[0].d ? -1 : b[1] - a[1]))
    .map(([r]) => r)
}

// The list grows as it is scrolled: the first PAGE rows, then PAGE more whenever its end comes
// within a screen or so. A 400-workout history rendered every row (some 1500 components) on each
// open. How far it had grown is kept for the session, so coming back (the back button, the edge
// swipe) renders the same rows and the page lands where it was scrolled to.
export const HISTORY_PAGE = 60
let grownTo = HISTORY_PAGE

export default function History() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const workouts = useWorkouts()
  const rows = historyRows(S)
  const [shown, setShown] = useState(() => Math.max(HISTORY_PAGE, grownTo))
  const end = useRef(null)
  const more = rows.length > shown
  useEffect(() => {
    grownTo = Math.max(grownTo, shown)
  }, [shown])
  useEffect(() => {
    if (!more) return
    const IO = typeof window !== 'undefined' ? window.IntersectionObserver : undefined
    // Without an observer (an old engine) the list is simply whole, as before.
    if (typeof IO !== 'function') {
      setShown(Infinity)
      return
    }
    const io = new IO(
      es => {
        if (es.some(e => e.isIntersecting)) setShown(n => n + HISTORY_PAGE)
      },
      { rootMargin: '0px 0px 1200px 0px' }
    )
    if (end.current) io.observe(end.current)
    return () => io.disconnect()
  }, [more, shown])
  return (
    <>
      <div className="hdr">
        <button
          className="iconbtn"
          data-back="/stats"
          data-tour="history-back"
          onClick={() => nav('/stats')}
          aria-label={t('Stats')}
        >
          <Icon name="chevronLeft" />
        </button>
        <div style={{ flex: 1, marginInlineStart: 12 }}>
          <h1>{t('History')}</h1>
          <div className="sub">{tn('{0} workout', '{0} workouts', workouts.length)}</div>
        </div>
      </div>
      {rows.length > 0 && (
        <Button icon="plus" data-tour="history-add" onClick={logPastWorkoutSheet} style={{ marginBottom: 12 }}>
          {t('Log a past workout')}
        </Button>
      )}
      {rows.length ? (
        <>
          <div className="list">
            {(more ? rows.slice(0, shown) : rows).map((r, i) =>
              r.w ? (
                <WorkoutRow
                  key={r.w.id}
                  w={r.w}
                  tour={i === 0 ? 'history-row' : undefined}
                  onClick={() => workoutDetailSheet(r.w)}
                />
              ) : r.act ? (
                <ActivityRow key={'act-' + r.act.id} a={r.act} />
              ) : (
                <DayNoteRow key={'note-' + r.d} iso={r.d} note={r.note} />
              )
            )}
          </div>
          {more && <div ref={end} aria-hidden="true" style={{ height: 1 }} />}
        </>
      ) : (
        <EmptyState icon="history" text={t('No workouts yet. Your first one will land here.')}>
          <Button variant="tinted" icon="plus" data-tour="history-add" onClick={logPastWorkoutSheet}>
            {t('Log a past workout')}
          </Button>
        </EmptyState>
      )}
    </>
  )
}
