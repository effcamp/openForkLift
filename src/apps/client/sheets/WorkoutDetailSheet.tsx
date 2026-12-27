import { CircuitResults } from '../components/CircuitCard.tsx'
import { Fragment, useEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import { useStore } from '../store/useStore.ts'
import { editGymRecords } from '../store/gym-records.ts'
import { isEasy, isShort } from '@forklift/core/cut-sets'
import { exUnitOf, exUnitTag, viewEntry } from '@forklift/core/ex-unit'
import { EXIDX, isAssisted } from '@forklift/core/exercises'
import { workoutGymLabel } from '../lib/gym-inventory.ts'
import { workoutKcal } from '../lib/active-energy.ts'
import { fmtClock, fmtDate, fmtNum, exerciseNameText, fmtVol, fmtWeight, fmtDur, durPart } from '@forklift/core/format'
import {
  workoutVolume,
  sessionVolume,
  countsWarmups,
  sessionSections,
  setLabel,
  NOTE_MAX
} from '@forklift/core/history'
import { t, tn, exerciseNameFor, exerciseNameClass } from '@forklift/core/i18n'
import { nameIn } from '../lib/a11y-name.ts'
import { nav, closeThenNav } from '../lib/nav.ts'
import { Thumb } from '../components/Media.tsx'
import WorkoutHeart from '../components/WorkoutHeart.tsx'
import WorkoutMediaSection from '../components/WorkoutMedia.tsx'
import { workoutMediaOf } from '@forklift/core/media-refs'
import Icon from '../components/Icon.tsx'
import { Button } from '../components/ui.tsx'
import { glyphOf } from '../lib/glyphs.ts'
import { printWorkout } from '../lib/report-print.ts'
import { formulaOf } from '@forklift/core/onerm'
import { setTrendOn, setTrendsFor, lastTimeBefore, trendGlyph, trendLabel } from '../lib/set-trend.ts'
import { setNoteOf } from '@forklift/core/set-notes'
import { setTagOf, setTagName } from '@forklift/core/set-tags'
import { entryDbLoad } from '@forklift/core/dumbbells'
import { speedUnitOf } from '@forklift/core/speed'
import { savedEntryRecords, liveRecordsOn } from '../lib/set-records.ts'
import { RecordBadge } from '../components/SetRecord.tsx'
import { isWarmupRow, hasCompletedWork, isSideSet, sidesAgree } from '@forklift/core/workout-model'
import { entryTimes } from '../lib/exercise-time.ts'
import { saveSessionAsRoutine } from '../lib/session-routines.ts'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.ts'
import { knownTimes, sameWorkout } from '@forklift/core/workout-date'
import { editCompletedSession } from '../lib/session-edit.ts'
import { sanitizeHr } from '../lib/heart-rate.ts'
import { setName } from '../lib/set-name.ts'
import { workoutText } from '../lib/workout-text.ts'
import { copyText } from '../lib/clipboard.ts'
import type { Entry, SetRow, State, Workout } from '@forklift/core/model'
import { AutoEndedNote } from './AutoEndedNote.tsx'
import { confirmSheet } from './ConfirmSheet.tsx'
import { exerciseDetailSheet } from './ExerciseDetailSheet.tsx'
import { exerciseHistorySheet } from './ExerciseHistorySheet.tsx'
import { menuPopover } from './MenuSheet.tsx'
import { repeatWorkout } from './StartWorkout.tsx'
import { workoutDateSheet, workoutDurationSheet } from './WorkoutTimeSheets.tsx'
import { toast, S, ui } from './shared.ts'

// Both arms or legs the same read as one: "L+R 25×15", not "L 25×15 · R 25×15".
function setText(e: Entry, s: SetRow, speedUnit: string): string {
  if (!isSideSet(s)) return setLabel(e.id, s, e.target, speedUnit)
  // A line that has to break does so between the sides, not after the R.
  if (!sidesAgree(s)) return setLabel(e.id, s, e.target, speedUnit).replace(' · R ', ' · R\u00a0')
  const { sides, ...row } = s
  return t('L+R {0}', setLabel(e.id, { ...row, ...sides.L }, e.target, speedUnit))
}

/** A set's heart rate, in a column of its own beside the set. */
function SetHr({ s }: { s: SetRow }) {
  const hr = sanitizeHr(s.hr)
  if (!hr) return null
  return (
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a heart and two numbers, named as one
    <span className="wd-hr" role="img" aria-label={t('Heart rate: {0} on average, {1} at most', hr.avg, hr.max)}>
      ♥ {hr.avg}/{hr.max}
    </span>
  )
}

/** A set's own note and colour tag, as marks after it. */
function SetMarks({ s }: { s: SetRow }) {
  const note = setNoteOf(s)
  const tag = setTagOf(s)
  return (
    <>
      {note && (
        <Icon name="note" className="setnote-mark" role="img" aria-hidden="false" aria-label={t('Note: {0}', note)} />
      )}
      {tag && (
        <span
          className="settag"
          role="img"
          style={{ '--tag': tag.color } as CSSProperties}
          aria-label={t('Colour tag: {0}', setTagName(tag.id))}
        >
          {tag.shape}
        </span>
      )}
    </>
  )
}

const hasHr = (e: Entry) => e.sets.some(s => hasCompletedWork(s) && sanitizeHr(s.hr))

const entryName = (e: Entry) => (EXIDX[e.id] ? exerciseNameFor(EXIDX[e.id]) : e.n || e.id)

// A per-side hold is one row per side: it says which, as a per-side lift does ("L 15×8 · R 15×7").
const sideOfHold = (s: SetRow) =>
  (s.side === 'L' || s.side === 'R') && Number(s.sec) > 0 && !(Number(s.r) > 0) && !isSideSet(s) ? s.side : ''

// An exercise's sets as logged. Each with its arrow against the same set last time (#907,
// lib/set-trend.ts): last time as the log stood before this workout, so an old one is never held
// against a later.
function DetailSets({ st, w, e }: { st: State; w: Workout; e: Entry }) {
  const trendsOn = setTrendOn(st) && e.easy !== true
  const ve = viewEntry(st, e)
  const last = trendsOn ? lastTimeBefore(st, w, e) : null
  const trends = last ? setTrendsFor(ve, viewEntry(st, { ...last, id: e.id }), { formula: formulaOf(st) }) : []
  // The same trophies the sets earned live (lib/set-records.ts), against the workouts before this one.
  const recs = liveRecordsOn(st) ? savedEntryRecords(st, w, e, { as: entryDbLoad(e), formula: formulaOf(st) }) : []
  const unit = exUnitOf(st, e.id)
  const shown = ve.sets.map((s, j) => [s, j] as const).filter(([s]) => hasCompletedWork(s))
  if (!shown.length) return t('no sets')
  // With a heart rate each set takes a line, so the readings stand in one column.
  const lines = hasHr(e)
  return shown.map(([s, j], k) => {
    const trend = trends[j],
      rec = recs[j],
      side = sideOfHold(s)
    const set = (
      <span className="wd-set">
        {(side ? t(side) + ' ' : '') + setText(e, s, speedUnitOf(st))}
        {trend && (
          <span
            className={'settrend inline ' + (trend.dir > 0 ? 'up' : trend.dir < 0 ? 'down' : 'same')}
            role="img"
            aria-label={trendLabel(trend, unit)}
            title={trendLabel(trend, unit)}
          >
            {trendGlyph(trend)}
          </span>
        )}
        {rec && rec.length > 0 && <RecordBadge kinds={rec} assisted={isAssisted(e.id)} />}
        <SetMarks s={s} />
      </span>
    )
    return lines ? (
      <span key={j} className="wd-line">
        {set}
        <SetHr s={s} />
      </span>
    ) : (
      <Fragment key={j}>
        {k > 0 && '  ·  '}
        {set}
      </Fragment>
    )
  })
}

// Every set's note of an entry.
const setNotesOf = (e: Entry) =>
  (e.sets || [])
    .map((s, i) => ({ i, s }))
    .filter(x => setNoteOf(x.s) && hasCompletedWork(x.s))
    .map(({ i, s }) => ({ i, label: setName(e, i), note: setNoteOf(s) }))

// One exercise of the workout: its picture opens its details, the rest its history. Tapping an
// exercise opens its history (Discord 'Improvement ideas'): from one session to the curve it sits
// on, which is the question a past workout raises most often.
function EntryRow({ st, w, e, time }: { st: State; w: Workout; e: Entry; time: number | undefined }) {
  const ex = EXIDX[e.id]
  // The row is not a button (card dismiss pass): the text opens the history, stretched over the row
  // (.tap-main), and the picture is its own button above it for the exercise's details.
  return (
    <div className="row wd-ex tap-host" style={{ alignItems: 'flex-start' }}>
      {ex && (
        <button
          type="button"
          className="wd-thumb"
          aria-label={nameIn(exerciseNameText(ex), t('Details'))}
          aria-haspopup="dialog"
          onClick={() => exerciseDetailSheet(ex)}
        >
          <Thumb ex={ex} />
        </button>
      )}
      <button
        type="button"
        className="grow item-open tap-main"
        aria-haspopup="dialog"
        onClick={() => exerciseHistorySheet(e.id)}
      >
        <span className={`tt ${exerciseNameClass(ex)}`} style={{ fontWeight: 600 }}>
          {entryName(e)}{' '}
          {w.prs && w.prs.includes(e.id) && (
            <span className="pr">
              <Icon name="trophy" />
              PR
            </span>
          )}
        </span>
        {/* An exercise in a unit of its own (#657) reads in it, and says which. */}
        <span className="ss">
          <DetailSets st={st} w={w} e={e} />
          {exUnitTag(st, e.id)}
        </span>
        {(time ?? 0) > 0 && (
          <span className="small dim wd-time">
            <Icon name="timer" />
            {fmtDur(Math.max(time!, 60000))}
          </span>
        )}
        {(e.cut ?? 0) > 0 && (
          <span className="small dim" style={{ marginTop: 3 }}>
            {tn('{0} set cut', '{0} sets cut', e.cut ?? 0)}
          </span>
        )}
        {e.note && (
          <span className="small dim" style={{ marginTop: 3 }}>
            {e.notePin && (
              <Icon
                name="pin"
                style={{
                  fontSize: 'var(--fs-caption)',
                  marginInlineEnd: 4,
                  verticalAlign: '-1px',
                  color: 'var(--gold-ink)'
                }}
              />
            )}
            {e.note}
          </span>
        )}
        {/* Each set's own note (core/set-notes.ts), under the sets: "Set 2: grip slipped". */}
        {setNotesOf(e).map(n => (
          <span key={n.i} className="small dim setnote-hist">
            <Icon name="note" />
            {n.label}: {n.note}
          </span>
        ))}
      </button>
      <Icon name="chevronRight" className="chev" style={{ alignSelf: 'center' }} />
    </div>
  )
}

// Exercises done as a superset stay together under a "Superset" label and one bar, the way the
// routine editor shows them (Discord: "supersets aren't shown at all"). Adjacent entries with
// the same tag, as in the workout itself; a workout finished before the tag was kept has none.
function EntryRows({
  st,
  w,
  units,
  times
}: {
  st: State
  w: Workout
  units: number[][]
  times: (number | undefined)[]
}) {
  return units.map(unit => {
    if (unit.length < 2) return <EntryRow key={unit[0]} st={st} w={w} e={w.entries[unit[0]!]!} time={times[unit[0]!]} />
    return (
      <div key={'ss' + unit[0]} className="wd-ss">
        <div className="ss-label">
          <Icon name="link" />
          {t('Superset')}
        </div>
        {unit.map(i => (
          <EntryRow key={i} st={st} w={w} e={w.entries[i]!} time={times[i]} />
        ))}
      </div>
    )
  })
}

// One routine's part of a combined session, with its sets and volume.
function RoutineSection({
  st,
  w,
  g,
  times
}: {
  st: State
  w: Workout
  g: ReturnType<typeof sessionSections>[number]
  times: (number | undefined)[]
}) {
  const r = g.rid ? st.routines.find(x => x.id === g.rid) : null
  const items = g.items.map(i => w.entries[i]!)
  const setN = items.reduce((n, e) => n + e.sets.filter(s => s.done && !isWarmupRow(s)).length, 0)
  const vol = workoutVolume({ entries: items }, { warmups: countsWarmups(st) })
  return (
    <div>
      <div
        className="row between"
        style={{ margin: '2px 0 8px', paddingBottom: 6, borderBottom: '1px solid var(--sep)' }}
      >
        <div className="row" style={{ gap: 7, fontWeight: 600 }}>
          {r && <Icon name={glyphOf(r.emoji)} />}
          {r ? r.name : t('Freestyle')}
        </div>
        <div className="small dim">
          {t('{0} sets', setN)} · {fmtVol(vol, st.unit)}
        </div>
      </div>
      <EntryRows st={st} w={w} units={g.units} times={times} />
    </div>
  )
}

// The first line under the name: when it was. From start to end is by the clock, the length without the pauses. No
// times without a length worth showing, nor where only the day was ever known (knownTimes).
function whenLine(w: Workout): string {
  const length = durPart(w.end! - w.start!)
  const times = length.length ? knownTimes(w) : null
  return [
    fmtDate(w.d, true),
    // The spaces around "to" never break the line.
    ...(times ? [t('{0}\u00a0to\u00a0{1}', fmtClock(times.start), fmtClock(times.end))] : []),
    ...length
  ].join(' · ')
}

// The second: gym, volume, body weight, energy.
function summaryLine(st: State, w: Workout, kcal: ReturnType<typeof workoutKcal>): string {
  return [
    ...(workoutGymLabel(st, w) ? [workoutGymLabel(st, w)] : []),
    fmtVol(sessionVolume(w, st), st.unit),
    ...(isEasy(w) ? [t('Easy session')] : []),
    ...(isShort(w) ? [t('Short, {0} min', w.short)] : []),
    ...(w.bw ? [fmtWeight(w.bw, st.unit)] : []),
    ...(kcal
      ? [
          kcal.fromWorkout
            ? t('≈ {0} kcal', fmtNum(kcal.kcal))
            : t('≈ {0} kcal ({1})', fmtNum(kcal.kcal), fmtWeight(kcal.weight, st.unit))
        ]
      : [])
  ].join(' · ')
}

function WorkoutDetail({ w, close, again }: { w: Workout; close: () => void; again?: (() => void) | null }) {
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const onNoteFocus = useSheetKeyboard(noteRef)
  const st = useStore(s => s.S)
  const update = useStore(s => s.update)
  // The session note is editable here rather than only at the finish sheet: what you want to
  // record about a session is often clearer once you have looked at what you actually did.
  const [note, setNote] = useState(w.note || '')
  const saveNote = () =>
    editGymRecords(s => {
      const rec = s.workouts.find(x => sameWorkout(x, w))
      if (!rec) return
      const text = note.trim().slice(0, NOTE_MAX)
      if (text === (rec.note || '')) return
      if (text) rec.note = text
      else delete rec.note
    })
  // onBlur alone loses the note: Escape, the Android back gesture and swipe-to-dismiss all
  // close the sheet without ever moving focus out of the textarea. Flush on unmount too. The
  // ref is what makes that work — a cleanup closes over the note from its own render, which
  // is the empty string this started with.
  const latest = useRef(note)
  latest.current = note
  const initial = useRef(w.note || '')
  useEffect(
    () => () => {
      const text = latest.current.trim().slice(0, NOTE_MAX)
      if (text === initial.current) return
      editGymRecords(s => {
        const rec = s.workouts.find(x => sameWorkout(x, w))
        if (!rec || text === (rec.note || '')) return // deleted from this very sheet, or already saved
        if (text) rec.note = text
        else delete rec.note
      })
    },
    []
  )
  // How long each exercise took, from its ticks (lib/exercise-time.ts); none for imported history.
  const times = entryTimes(w)
  // Copied with the note as it stands in the box, which may not be saved yet.
  const copyAsText = async () => {
    const rec = { ...(st.workouts.find(x => sameWorkout(x, w)) || w), note: note.trim() }
    toast(
      (await copyText(
        workoutText(rec, {
          unit: st.unit,
          nameOf: entryName,
          speedUnit: speedUnitOf(st),
          warmups: countsWarmups(st),
          state: st
        })
      ))
        ? t('Copied')
        : t('Could not copy')
    )
  }
  const saveAsPdf = () => {
    saveNote()
    const rec = { ...(st.workouts.find(x => sameWorkout(x, w)) || w), note: note.trim() }
    printWorkout(st, rec, { owner: useStore.getState().user?.name || '' })
  }
  // A combined session's entries carry a `rid`; group them into per-routine sections in merge
  // order, with each section's supersets paired inside it (sessionSections, which "Copy as text"
  // reads the workout through too). A legacy single-routine workout (one routineIds, or no rid
  // anywhere) renders flat.
  // The note lives in a textarea that only writes on blur, and moving the workout re-keys a
  // legacy record — so whatever leaves this sheet flushes it first and stops the unmount hook
  // writing it a second time.
  const flushNote = () => {
    saveNote()
    initial.current = latest.current.trim().slice(0, NOTE_MAX)
  }
  const saveAsRoutine = () =>
    confirmSheet({
      title: t('Save as routine?'),
      message: t('Create an independent routine from these exercise targets. Your workout history is kept.'),
      confirmText: t('Save'),
      onConfirm: () => {
        let id = null as string | null
        try {
          editGymRecords(s => {
            id = saveSessionAsRoutine(s, w, w.name)
          })
        } catch (e) {
          toast(t(e instanceof Error ? e.message : String(e)))
          return
        }
        close()
        nav('/plan/r/' + id)
      }
    })
  // Matched the way the edits above are, not by id: a workout from before ids has none, and
  // filtering on `x.id !== undefined` took every other one of them with it.
  const deleteWorkout = () =>
    confirmSheet({
      title: t('Delete workout?'),
      message:
        t('This removes it from your history for good.') + mediaGoesToo(S().workouts.find(x => sameWorkout(x, w))),
      confirmText: t('Delete'),
      danger: true,
      onConfirm: () => {
        // Two in the history may have one id (from a backup of before #502): only this one goes.
        const all = S().workouts
        const at = all.includes(w) ? all.indexOf(w) : all.findIndex(x => sameWorkout(x, w))
        editGymRecords(s => {
          s.workouts = s.workouts.filter((_, i) => i !== at)
        })
        close()
        toast(t('Workout deleted'))
      }
    })
  // The editor starts from the record as it is, so a note typed here has to be in it first:
  // openOptions flushes it, and the unmount hook then has nothing left to write over it.
  const editWorkout = () => {
    try {
      update(state => {
        editCompletedSession(state, w)
      })
      closeThenNav(close, '/workout')
    } catch (error) {
      toast(t(error instanceof Error ? error.message : String(error)))
    }
  }
  // Everything a past workout can do, behind ⋯ at the top, where every sheet has it (#323): Edit
  // and Repeat used to be buttons at the foot, under the edge of the screen for most workouts.
  // Repeat is the same exercises again, today, as a new session (#58); the record stays as it is.
  const openOptions = (e: MouseEvent<HTMLButtonElement>) => {
    flushNote()
    const running = st.active ? { disabled: true, sub: t('Finish the current workout first.') } : {}
    menuPopover(e.currentTarget, t('Workout options'), [
      { icon: 'pencil', label: t('Edit workout'), onClick: editWorkout, ...running },
      { icon: 'reset', label: t('Repeat today'), onClick: () => repeatWorkout(w, close), ...running },
      { icon: 'calendar', label: t('Change date & time'), onClick: () => workoutDateSheet(w, close) },
      { icon: 'stopwatch', label: t('Change duration'), onClick: () => workoutDurationSheet(w, close) },
      { icon: 'plus', label: t('Save as routine'), onClick: saveAsRoutine },
      { icon: 'copy', label: t('Copy as text'), onClick: copyAsText },
      { icon: 'note', label: t('Save as PDF'), onClick: saveAsPdf },
      { icon: 'trash', label: t('Delete workout'), danger: true, onClick: deleteWorkout }
    ])
  }
  const groups = sessionSections(w.entries)
  const grouped = groups.length > 1 || (groups[0] && groups[0].rid && (w.routineIds || []).length > 1)
  const kcal = workoutKcal(st, w)
  return (
    <>
      <div className="wd-top">
        <h3>{w.name}</h3>
        <button
          type="button"
          className="iconbtn"
          data-tour="wd-options"
          aria-label={t('Workout options')}
          aria-haspopup="dialog"
          onClick={openOptions}
        >
          <Icon name="more" />
        </button>
      </div>
      {/* The estimated active energy (lib/active-energy.ts, #1368): the number Health
        Connect gets, marked as an estimate with ≈ since no watch measured it. The body weight it used
        follows in brackets unless it is the workout's own, which the line already shows. */}
      <div className="muted small" style={{ marginBottom: 12 }}>
        <div>{whenLine(w)}</div>
        <div>{summaryLine(st, w, kcal)}</div>
      </div>
      <WorkoutHeart w={w} close={close} />
      {/* What the pair of numbers beside a set is (lib/heart-rate.ts hrFromSamples). */}
      {w.entries.some(hasHr) && (
        <div className="muted small" style={{ margin: '-6px 0 12px' }}>
          {t('♥ average/highest during each set')}
        </div>
      )}
      {/* Ended by itself (lib/forgotten-workout.ts): said so, with Reopen for 24 hours. */}
      <AutoEndedNote w={w} close={close} />
      {/* Circuits, AMRAPs, EMOMs and intervals: the score and the round times (lib/circuit.ts). */}
      <CircuitResults w={w} />
      {grouped ? (
        groups.map(g => <RoutineSection key={g.rid || '__none'} st={st} w={w} g={g} times={times} />)
      ) : (
        <EntryRows st={st} w={w} units={groups[0]?.units || []} times={times} />
      )}
      {/* Progress photos and form-check videos: added and removed right here, on the saved record. */}
      <WorkoutMediaSection w={w} />
      <div className="small muted" style={{ margin: '4px 0 6px' }}>
        {t('Session note')}
      </div>
      <textarea
        ref={noteRef}
        className="input"
        rows={2}
        maxLength={NOTE_MAX}
        value={note}
        data-tour="wd-note"
        placeholder={t('How the session went as a whole.')}
        onFocus={onNoteFocus}
        onChange={e => setNote(e.target.value)}
        onBlur={saveNote}
      />
      {/* Opened from Home's today row once today is done (Discord): the routine again, as a second
        session, the way a tap on that row used to start it straight away. */}
      {again && !st.active && (
        <>
          <div style={{ height: 14 }} />
          <Button
            icon="play"
            onClick={() => {
              flushNote()
              close()
              again()
            }}
          >
            {t('Start another session')}
          </Button>
        </>
      )}
    </>
  )
}
// The sentence a workout's Delete adds when its photos and videos go with it — every file the
// record lists, shown or not. Empty when it has none.
export function mediaGoesToo(rec: Workout | null | undefined) {
  const n = workoutMediaOf(rec, Infinity).length
  return n ? ' ' + tn('Its photo or video is deleted with it.', 'Its {0} photos or videos are deleted with it.', n) : ''
}
// `again`, from Home's today row: a Start another session button that runs it after closing.
export const workoutDetailSheet = (w: Workout, { again }: { again?: () => void } = {}) =>
  ui().openSheet(close => <WorkoutDetail w={w} close={close} again={again} />)
