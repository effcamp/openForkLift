import { useStore } from '../store/useStore.ts'
import { fmtDate, todayISO, exCount } from '@forklift/core/format'
import { effectiveRoutineIds } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import Icon from '../components/Icon.tsx'
import { Button } from '../components/ui.tsx'
import { glyphOf } from '../lib/glyphs.ts'
import { tappable } from '../lib/use-sheet-keyboard.ts'
import { deriveSessionName } from '../lib/session-merge.ts'
import { workoutsOn } from '@forklift/core/backfill'
import { activitiesOn } from '../lib/activities.ts'
import { activitySheet, ActivityRow } from '../components/ActivitySheet.tsx'
import { queueRemaining, pinState } from '@forklift/core/queue'
import { DAY_NOTE_LABEL, DAY_NOTE_ICON, dayNoteOf, canNoteDay } from '@forklift/core/day-notes'
import type { Routine, State } from '@forklift/core/model'
import { dayNoteSheet } from './DayNoteSheet.tsx'
import { logPastWorkoutSheet } from './LogPastWorkoutSheet.tsx'
import { update, toast, ui } from './shared.ts'

// What a pick says once made.
function setMessage(st: State, v: string, iso: string): string {
  return v === ''
    ? t('Back to weekly plan')
    : v === 'rest'
      ? t('{0} set to rest', fmtDate(iso))
      : t('{0} planned for {1}', (st.routines.find(r => r.id === v) || {}).name, fmtDate(iso))
}

// The day's note, or the row to add one.
function DayNoteRow({ iso, note }: { iso: string; note: ReturnType<typeof dayNoteOf> }) {
  return (
    <div className="day-note" style={{ marginBottom: 14 }}>
      <div className="item day-note-row" {...tappable(() => dayNoteSheet(iso))}>
        <span className="lrow-i" style={{ background: 'var(--surface-3)' }}>
          <Icon name={note?.tag ? DAY_NOTE_ICON[note.tag] : 'note'} />
        </span>
        <div className="grow">
          {note ? (
            <>
              <div className="tt">{note.tag ? t(DAY_NOTE_LABEL[note.tag]) : t('Day note')}</div>
              {note.text && (
                <div className="ss" style={{ whiteSpace: 'pre-wrap' }}>
                  {note.text}
                </div>
              )}
            </>
          ) : (
            <div className="tt">{t('Add a note for this day')}</div>
          )}
        </div>
        <Icon name={note ? 'pencil' : 'plus'} className="chev" />
      </div>
    </div>
  )
}

// The activities logged on the day, and the row to log one.
function DayActivities({
  iso,
  acts,
  close
}: {
  iso: string
  acts: ReturnType<typeof activitiesOn>
  close: () => void
}) {
  return (
    <div className="day-note day-recov" style={{ marginBottom: 14 }}>
      {acts.map(a => (
        <ActivityRow key={a.id} a={a} showDate={false} />
      ))}
      {iso <= todayISO() && (
        <div
          className="item act-row"
          {...tappable(() => {
            close()
            activitySheet({ day: iso })
          })}
        >
          <span className="lrow-i act-i" aria-hidden="true">
            <Icon name="figureRun" />
          </span>
          <div className="grow">
            <div className="tt">{t('Log an activity')}</div>
            <div className="ss">{t('A run, a ride, a match')}</div>
          </div>
          <Icon name="plus" className="chev" />
        </div>
      )}
    </div>
  )
}

/* ============================ day override / assign ============================ */
function DayOverride({ iso, close }: { iso: string; close: () => void }) {
  const st = useStore(s => s.S)
  const dayPlan = st.dayPlan!
  const hasOvr = dayPlan[iso] !== undefined
  // A fulfilled pin (a coach session pinned here and since done) reads as no override, as it does
  // everywhere else — the row to clear the leftover entry stays.
  const changed = hasOvr && pinState(st, dayPlan[iso], todayISO(), iso) !== 'done'
  // The plan the day would have without its override — the weekday's routines, and in a coach
  // week the queue's session for the day in front of them, same as the Home row shows.
  const { [iso]: _ovr, ...noOvr } = dayPlan
  const weeklyNames = effectiveRoutineIds({ ...st, dayPlan: noOvr }, iso)
    .map(id => st.routines.find(r => r.id === id)?.name)
    .filter((n): n is string => !!n)
  // A weekday can hold several routines; the per-date override stays single-pick, so picking
  // one here collapses a combined day to it (docs/design/COMBINE_ROUTINES.md). The check marks
  // show everything currently planned for the day.
  const effIds = effectiveRoutineIds(st, iso)
  // A planned day in the past with nothing logged was missed — or trained and never logged,
  // like a run you forgot to start the app for (#284). Logging it opens "Log a past workout" on
  // that date with the day's routines picked, where the time and the duration can still change.
  const missed = iso < todayISO() && effIds.length > 0 && !workoutsOn(st, iso).length
  const logIt = () => {
    close()
    logPastWorkoutSheet({ iso, routineIds: effIds })
  }
  // The day's note (core/day-notes.ts): one per day, on any day, trained or not. Quiet on
  // purpose: a row, not a button.
  const note = dayNoteOf(st, iso)
  const acts = activitiesOn(st, iso)
  const canNote = !!note || canNoteDay(iso)
  // The coach week's sessions still to do come first, in slot order: picking one here pins it
  // to this day — the same per-date override, read back by queueNext (core/queue.ts). A session
  // already pinned to another day says so in place of its exercise count. Done sessions and
  // your own routines follow in the plain list.
  const remaining = queueRemaining(st)
  // Your own rotation's pass (its rotationId matches the saved rotation) is your loop, not a coach's week.
  const ownLoop = !!st.queue && !!st.rotation && st.queue.rotationId === st.rotation.id
  const coach = remaining.map(id => st.routines.find(r => r.id === id)).filter((r): r is Routine => !!r)
  // Active pins straight from the plan (earliest day per session, today or later) — not the
  // row's 'pinned' items, which leave out the session pinned to today itself.
  const pinnedOn = Object.entries(dayPlan)
    .filter(([d, id]) => d >= todayISO() && remaining.includes(id))
    .sort()
    .reduce<Record<string, string>>((m, [d, id]) => (m[id] ? m : { ...m, [id]: d }), {})
  const set = (v: string) => {
    update(s => {
      if (!v) delete s.dayPlan![iso]
      else s.dayPlan![iso] = v
    })
    close()
    toast(setMessage(st, v, iso))
  }
  const row = (r: Routine) => (
    <div key={r.id} className="item" {...tappable(() => set(r.id))}>
      <span className="lrow-i">
        <Icon name={glyphOf(r.emoji)} />
      </span>
      <div className="grow">
        <div className="tt">{r.name}</div>
        <div className="ss">
          {pinnedOn[r.id] && pinnedOn[r.id] !== iso ? fmtDate(pinnedOn[r.id], true) : exCount(r.ex.length)}
        </div>
      </div>
      {effIds.includes(r.id) && <Icon name="check" className="accent" />}
    </div>
  )
  return (
    <>
      <h3>{fmtDate(iso, true)}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t('Weekly plan:')} {weeklyNames.length ? deriveSessionName(weeklyNames) : t('Rest')}
        {changed && <span style={{ color: 'var(--orange-ink)' }}> · {t('changed for this day')}</span>}
        <br />
        {t('Sick, missed a day or want a different session? Pick what to train instead.')}
      </div>
      {missed && (
        <div style={{ marginBottom: 14 }}>
          <Button variant="primary" icon="checkCircle" onClick={logIt}>
            {t('Log this workout')}
          </Button>
        </div>
      )}
      {canNote && <DayNoteRow iso={iso} note={note} />}
      {/* Activities on this day (lib/activities.ts): a run, a match. Logged by hand here too. */}
      {(acts.length > 0 || iso <= todayISO()) && <DayActivities iso={iso} acts={acts} close={close} />}
      {coach.length > 0 && (
        <>
          <h4 className="sec" style={{ marginTop: 0 }}>
            {ownLoop ? t('Your loop') : t('Coach week')}
          </h4>
          <div className="list" style={{ marginBottom: 8 }}>
            {coach.map(row)}
          </div>
        </>
      )}
      <div className="list">
        {st.routines.filter(r => !remaining.includes(r.id)).map(row)}
        <div className="item" {...tappable(() => set('rest'))}>
          <span className="lrow-i" style={{ background: 'var(--surface-3)' }}>
            <Icon name="moon" />
          </span>
          <div className="grow">
            <div className="tt">{t('Rest / skip this day')}</div>
          </div>
          {effIds.length === 0 && <Icon name="check" className="accent" />}
        </div>
        {hasOvr && (
          <div className="item" {...tappable(() => set(''))}>
            <span className="lrow-i" style={{ background: 'var(--surface-3)' }}>
              <Icon name="reset" />
            </span>
            <div className="grow">
              <div className="tt">{t('Back to weekly plan')}</div>
            </div>
          </div>
        )}
      </div>
    </>
  )
}
export const dayOverrideSheet = (iso: string) => ui().openSheet(close => <DayOverride iso={iso} close={close} />)
