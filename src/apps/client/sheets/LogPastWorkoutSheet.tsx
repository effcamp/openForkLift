import { useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { fmtDate, todayISO, isoOf, uid } from '@forklift/core/format'
import { t, tn } from '@forklift/core/i18n'
import { navToWorkout } from '../lib/nav.ts'
import { workoutMediaOf } from '@forklift/core/media-refs'
import Stepper from '../components/Stepper.ts'
import DateField from '../components/DateField.tsx'
import { TypedWorkout } from '../components/TypedWorkoutSheet.tsx'
import { Button, SelectRow, Row } from '../components/ui.tsx'
import { buildCombinedEntries, deriveSessionName } from '../lib/session-merge.ts'
import { workoutsOn, backfillStart, historyAsOf } from '@forklift/core/backfill'
import { MAX_DURATION_MIN, endsInFuture } from '@forklift/core/workout-date'
import type { Exercise, Workout, Routine } from '@forklift/core/model'
import { type PickerOpts, exercisePicker } from './ExercisePicker.tsx'
import { toast, ui, S, update } from './shared.ts'

/* ============================ log a past workout ============================ */
// The same screen as a live session, pointed at another day. `backfill` on the active
// session is what tells the workout screen to drop the clock and the rest timers, and tells
// the finish path to file the workout where its date belongs instead of at the end.
// `initial` is a missed day of the plan (#284): its date, and the routines planned for it. A
// combined day is offered as the one session it plans, next to each routine on its own.
const PLANNED_DAY = '__planned-day'
interface PastInitial {
  iso: string
  routineIds?: string | string[] | null
}
function LogPastWorkout({ initial, close }: { initial: PastInitial | null; close: () => void }) {
  const st = useStore(s => s.S)
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  const planned = ([] as string[])
    .concat(initial?.routineIds || [])
    .map(id => st.routines.find(r => r.id === id))
    .filter((r): r is Routine => !!r)
  const [date, setDate] = useState(initial?.iso || isoOf(yesterday))
  const [time, setTime] = useState('18:00')
  const [dur, setDur] = useState(60)
  const [routineId, setRoutineId] = useState(planned.length > 1 ? PLANNED_DAY : planned[0]?.id || '')
  const today = todayISO()
  const options = [
    { value: '', label: t('Freestyle') },
    ...(planned.length > 1 ? [{ value: PLANNED_DAY, label: deriveSessionName(planned.map(r => r.name))! }] : []),
    ...st.routines.map(r => ({ value: r.id, label: r.name }))
  ]

  const go = (replaceId: string | null) => {
    close()
    const routineIds = routineId === PLANNED_DAY ? planned.map(r => r.id) : routineId ? [routineId] : []
    beginBackfill({ iso: date, time, durationMin: Math.max(1, dur), routineIds, replaceId })
  }
  const submit = () => {
    if (!date || date > today) {
      toast(t('Pick a day up to today'))
      return
    }
    if (!(dur >= 1)) {
      toast(t('Enter how long it took (at least 1 minute).'))
      return
    }
    if (dur > MAX_DURATION_MIN) {
      toast(t('That’s more than a day. Keep it to 24 hours or less.'))
      return
    }
    if (endsInFuture(date, time, dur)) {
      toast(t('That’s still in the future. Try an earlier start.'))
      return
    }
    const existing = workoutsOn(st, date)
    if (!existing.length) {
      go(null)
      return
    }
    ui().openSheet(
      c => (
        <SameDayChoice
          iso={date}
          existing={existing}
          close={c}
          onReplace={id => {
            c()
            go(id)
          }}
          onAdd={() => {
            c()
            go(null)
          }}
        />
      ),
      { kind: 'center' }
    )
  }

  return (
    <>
      <h3>{t('Log a past workout')}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t('Logged on the usual workout screen, without timers.')}
      </div>
      <Row icon="calendar" title={t('Date')}>
        <DateField compact value={date} max={today} onChange={setDate} label={t('Date')} />
      </Row>
      <Row icon="clock" title={t('Start time')}>
        <input type="time" className="timef" value={time} onChange={e => setTime(e.target.value)} />
      </Row>
      <Stepper
        label={t('Duration')}
        unit={t('min')}
        value={dur}
        step={5}
        min={0}
        decimal={false}
        invalid={!(dur >= 1) || dur > MAX_DURATION_MIN}
        onChange={v => setDur(Math.round(v))}
      />
      {!(dur >= 1) && (
        <div className="small" style={{ color: 'var(--red)', marginTop: 6 }}>
          {t('Enter how long it took (at least 1 minute).')}
        </div>
      )}
      {dur > MAX_DURATION_MIN && (
        <div className="small" style={{ color: 'var(--red)', marginTop: 6 }}>
          {t('That’s more than a day. Keep it to 24 hours or less.')}
        </div>
      )}
      <div style={{ height: 8 }} />
      <SelectRow icon="dumbbell" title={t('Routine')} value={routineId} options={options} onChange={setRoutineId} />
      <div style={{ height: 18 }} />
      <Button variant="primary" onClick={submit}>
        {t('Continue')}
      </Button>
      {/* The same day written out as text instead (components/TypedWorkoutSheet.tsx). */}
      <div style={{ height: 8 }} />
      <Button
        variant="ghost"
        icon="pencil"
        data-typed-open
        onClick={() => {
          close()
          typedWorkoutSheet({ date, time, dur })
        }}
      >
        {t('Type it out instead')}
      </Button>
    </>
  )
}
// Three ways out when the day already has a workout. Replacing with several on that day means
// picking which one; the rest of the day is left alone. A workout with photos or videos says
// they come along.
function SameDayChoice({
  iso,
  existing,
  onReplace,
  onAdd,
  close
}: {
  iso: string
  existing: Workout[]
  onReplace: (id: string) => void
  onAdd: () => void
  close: () => void
}) {
  return (
    <div style={{ textAlign: 'center', padding: '4px 0' }}>
      <h3 style={{ marginBottom: 8 }}>{fmtDate(iso, true)}</h3>
      <div className="muted" style={{ marginBottom: 18, lineHeight: 1.5 }}>
        {t('There is already a workout on that day.')}
      </div>
      {existing.map(w => {
        // Replacing re-logs the sets; the photos and videos move to the new record (completeBackfill).
        const n = workoutMediaOf(w, Infinity).length
        return (
          <div key={w.id} style={{ marginBottom: 8 }}>
            <button className="btn danger" onClick={() => onReplace(w.id)}>
              {existing.length > 1 ? t('Replace') + ' · ' + w.name : t('Replace')}
            </button>
            {n > 0 && (
              <div className="small dim samed-media" style={{ marginTop: 4 }}>
                {tn(
                  'Its photo or video moves to the new workout.',
                  'Its {0} photos or videos move to the new workout.',
                  n
                )}
              </div>
            )}
          </div>
        )
      })}
      <button className="btn primary" onClick={onAdd}>
        {t('Add as second workout')}
      </button>
      <div style={{ height: 8 }} />
      <Button variant="ghost" className="dim" onClick={close}>
        {t('Cancel')}
      </Button>
    </div>
  )
}
// History's button hands this its click event; only a day from the plan counts as `initial`.
export function logPastWorkoutSheet(initial?: unknown) {
  if (S().active) {
    toast(t('Finish the current workout first.'))
    return
  }
  const from = initial && typeof (initial as Partial<PastInitial>).iso === 'string' ? (initial as PastInitial) : null
  ui().openSheet(close => <LogPastWorkout initial={from} close={close} />)
}
// The same sheet's "Type it out instead": one exercise per line, filed through core/log-workout.ts.
export function typedWorkoutSheet(initial?: { date?: string; time?: string; dur?: number } | null) {
  if (S().active) {
    toast(t('Finish the current workout first.'))
    return
  }
  const pickExercise = (onPick: (ex: Exercise) => void, opts: PickerOpts) => {
    const picker = exercisePicker(ex => {
      picker.close()
      onPick(ex)
    }, opts)
  }
  ui().openSheet(close => <TypedWorkout initial={initial} close={close} pickExercise={pickExercise} />)
}
// A backfilled session is built the way a live one is (buildCombinedEntries → buildPlannedEntry),
// so its entries carry the same stamps: the routine list, per-entry rid and the plan, no
// top-level routineId. One routine from the picker, or every routine of a missed combined day.
// Only from the history before that day (historyAsOf): a session logged later must not hand its
// progression back to the day it skipped.
function beginBackfill({
  iso,
  time,
  durationMin,
  routineIds,
  replaceId
}: {
  iso: string
  time: string
  durationMin: number
  routineIds: string[]
  replaceId: string | null
}) {
  const st = S()
  const start = backfillStart(iso, time)
  const past = historyAsOf(st, { d: iso, start, replaceId })
  const { entries, routineIds: rids, routines } = buildCombinedEntries(past, routineIds || [])
  update(s => {
    s.active = {
      id: uid(),
      d: iso,
      start,
      routineIds: rids,
      name: routines.length ? deriveSessionName(routines.map(r => r.name))! : t('Freestyle'),
      bw: null,
      cur: 0,
      entries,
      backfill: { durationMin, replaceId: replaceId || null }
      // Same layout snapshot as a live session (see beginWorkout).
    }
  })
  useUI.getState().stopRest()
  navToWorkout()
}
