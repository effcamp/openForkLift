import { useState } from 'react'
import { editGymRecords } from '../store/gym-records.ts'
import { todayISO } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import Stepper from '../components/Stepper.ts'
import DateField from '../components/DateField.tsx'
import { Button, Row } from '../components/ui.tsx'
import {
  moveWorkout,
  sameWorkout,
  startTimeOf,
  durationMinOf,
  setWorkoutDuration,
  MAX_DURATION_MIN,
  endsInFuture
} from '@forklift/core/workout-date'
import type { Workout } from '@forklift/core/model'
import { toast, S, ui } from './shared.ts'

/* ============================ workout detail ============================ */
// Correcting when a saved session happened: typed in from another app, or logged on the wrong
// day. Only its place in history moves — the sets, the volume and the notes are the record, and
// the session keeps the length it had. The PR badges of the exercises it trained are worked out
// again, because "this was a record" is a claim about the sessions before it.
type WorkoutEditProps = { w: Workout; onDone?: (() => void) | null; close: () => void }
function WorkoutDateEdit({ w, onDone, close }: WorkoutEditProps) {
  const [date, setDate] = useState(w.d)
  const [time, setTime] = useState(startTimeOf(w))
  const today = todayISO()
  const save = () => {
    if (!date || date > today) {
      toast(t('Pick a day up to today'))
      return
    }
    // Nothing to do, and nothing to push: a no-op save and a workout deleted from another
    // sheet both just close.
    if (date === w.d && time === startTimeOf(w)) {
      close()
      return
    }
    if (!(S().workouts || []).some(x => sameWorkout(x, w))) {
      close()
      return
    }
    // It keeps its length, so the end it would have is what has to be in the past.
    if (endsInFuture(date, time, durationMinOf(w))) {
      toast(t('That’s still in the future. Try an earlier start.'))
      return
    }
    editGymRecords(s => {
      const next = moveWorkout(s.workouts, w, date, time)
      if (next) s.workouts = next
    })
    close()
    onDone && onDone()
    toast(t('Workout moved'))
  }
  return (
    <>
      <h3>{t('Change date & time')}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t('The session keeps its length. Personal records are worked out again from the new order.')}
      </div>
      <Row icon="calendar" title={t('Date')}>
        <DateField compact value={date} max={today} onChange={setDate} label={t('Date')} />
      </Row>
      <Row icon="clock" title={t('Start time')}>
        <input type="time" className="timef" value={time} onChange={e => setTime(e.target.value)} />
      </Row>
      <div style={{ height: 18 }} />
      <Button variant="primary" onClick={save}>
        {t('Save')}
      </Button>
    </>
  )
}
export const workoutDateSheet = (w: Workout, onDone?: (() => void) | null) =>
  ui().openSheet(close => <WorkoutDateEdit w={w} onDone={onDone} close={close} />)

// Correcting how long a saved session ran — mostly the workout nobody ended until they got home
// (Discord). The start stays, the end follows it; the sets, the order of history and the badges
// do not depend on the length and are left alone.
function WorkoutDurationEdit({ w, onDone, close }: WorkoutEditProps) {
  const [dur, setDur] = useState(durationMinOf(w))
  // A cleared field reads as 0, and saving that made the session one minute long without a word
  // (QA 1.3.9): it is refused with the reason under the field, and the saved length stays.
  const durInvalid = !(dur >= 1)
  const durTooLong = dur > MAX_DURATION_MIN
  const save = () => {
    if (durInvalid) {
      toast(t('Enter how long it took (at least 1 minute).'))
      return
    }
    if (durTooLong) {
      toast(t('That’s more than a day. Keep it to 24 hours or less.'))
      return
    }
    let changed = false
    editGymRecords(s => {
      const next = setWorkoutDuration(s.workouts, w, dur) // at least a minute, however the field was left
      if (next) {
        s.workouts = next
        changed = true
      }
    })
    close()
    if (!changed) return
    onDone && onDone()
    toast(t('Duration changed'))
  }
  return (
    <>
      <h3>{t('Change duration')}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t('Forgot to finish on time? Set how long the session really took. It keeps its start time and its sets.')}
      </div>
      {/* min 0, not 1: the stepper would put a cleared field back to 1 as it lost focus to Save. */}
      {/* No max either: one would cut a typo down to a day on blur and save that without a word. */}
      <Stepper
        label={t('Duration')}
        unit={t('min')}
        value={dur}
        step={5}
        min={0}
        decimal={false}
        invalid={durInvalid || durTooLong}
        onChange={v => setDur(Math.round(v))}
      />
      {durInvalid && (
        <div className="small" style={{ color: 'var(--red)', marginTop: 6 }}>
          {t('Enter how long it took (at least 1 minute).')}
        </div>
      )}
      {durTooLong && (
        <div className="small" style={{ color: 'var(--red)', marginTop: 6 }}>
          {t('That’s more than a day. Keep it to 24 hours or less.')}
        </div>
      )}
      <div style={{ height: 18 }} />
      <Button variant="primary" onClick={save}>
        {t('Save')}
      </Button>
    </>
  )
}
export const workoutDurationSheet = (w: Workout, onDone?: (() => void) | null) =>
  ui().openSheet(close => <WorkoutDurationEdit w={w} onDone={onDone} close={close} />)
