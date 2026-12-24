import { lazy, Suspense, useState, type MouseEvent, type ReactNode } from 'react'
import { useNavigate, type NavigateFunction } from 'react-router-dom'
import { useStore } from '../store/useStore.ts'
import { editGymRecords, useRoutines, useWorkouts } from '../store/gym-records.ts'
import { useUI } from '../store/useUI.ts'
import {
  DAYN,
  DAYS,
  weekOrder,
  weekStartOf,
  uid,
  exCount,
  routineCount,
  todayISO,
  fmtDate
} from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import { nameIn, said } from '../lib/a11y-name.ts'
import { dayAssignSheet, confirmSheet, menuPopover, menuSheet } from '../sheets.tsx'
import Icon from '../components/Icon.tsx'
import LiftCalendar from '../components/LiftCalendar.tsx'
import ComingDays from '../components/ComingDays.tsx'
import EmptyState from '../components/EmptyState.tsx'
import { Button, Row, Section, Segmented } from '../components/ui.tsx'
import SwipeRow from '../components/SwipeRow.tsx'
import { copyRoutine, deleteRoutine, restoreRoutine, routineSnapshot } from '@forklift/core/routines'
import type { RoutineSnapshot } from '@forklift/core/routines'
import MiniBodyMap from '../components/MiniBodyMap.tsx'
import { workoutControls } from '../lib/workout-controls.ts'
import { tappable } from '../lib/use-sheet-keyboard.ts'
import { useListReorder, moved } from '../lib/use-list-reorder.ts'
import { glyphOf, DEFAULT_GLYPH } from '../lib/glyphs.ts'
import { queueOf, queueView, runningLoopIds } from '@forklift/core/queue'
import { deriveSessionName } from '../lib/session-merge.ts'
import { programmeById, programmeChip } from '@forklift/core/programmes'
import {
  scheduleModeOf,
  queueRecovery,
  rotationIds,
  saveRotation,
  startNewPass,
  startPass,
  stopPass,
  chooseRotation,
  sequenceOf,
  isSimpleSequence,
  placeOfPass,
  segmentAt,
  trainedAhead,
  REST
} from '@forklift/core/rotation'
import { groupRoutines, folderOpen, setFolderOpen } from '../lib/routine-folders.ts'
import { isFavRoutine } from '../lib/routine-favs.ts'
import { routineFromWorkoutSheet } from '../components/RoutineFromWorkout.tsx'
import { routineSources } from '../lib/session-routines.ts'
import { libraryCountText } from '../lib/hidden-exercises.ts'
import { backToFixedWeek } from '../lib/fixed-week.ts'
import { rememberPlanView, usePlanView } from '../lib/plan-view.ts'
import type { Rotation, Routine, State } from '@forklift/core/model'
import { weekdayOf } from '@forklift/core/time'

// Lift's Exercises view is the library screen, fetched the first time it is opened (App.tsx
// loads it lazily as well).
const Library = lazy(() => import('./Library.tsx'))

/** The pass that runs (core/queue.ts queueOf). */
interface Queue {
  ids: string[]
  label?: string
  rotationId?: string
  [key: string]: unknown
}
/** One row of the pass, and where it stands. */
interface QueueItem {
  state: 'done' | 'next' | 'later' | 'pinned'
  on?: string
}
type Update = (fn: (s: State) => void) => void
// A weekday's routines; an older profile may hold one id as a string.
const weekDay = (S: State, d: number) => S.week?.[d]
/** What deleting a routine took with it, for its Undo (core/routines.ts routineSnapshot). */
type RoutineSnap = RoutineSnapshot
/** The loop, its round and the day plan around a change to them, for its Undo. */
interface LoopChange {
  snap: { rotation: Rotation | null; queue: Queue | null } & Required<Pick<State, 'dayPlan' | 'planSince'>>
  mark: string
}
/** What taking a routine out of the loop changed, for its Undo. */
interface TakeOut extends LoopChange {
  id: string
  at: number
  label: string
}
/** Routines under one folder header, or the Favourites. */
interface RoutineGroup {
  folder: string
  fav?: boolean
  routines: Routine[]
}

const favsThenFolders = (routines: Routine[]): RoutineGroup[] => [
  ...(routines.some(isFavRoutine) ? [{ folder: '', fav: true, routines: routines.filter(isFavRoutine) }] : []),
  ...groupRoutines(routines.filter(r => !isFavRoutine(r)))
]

/* Undo for Plan's two removals (v1.3.11). Both go through the store's normal update, so sync
   sees an ordinary edit. */

/** Deletes a routine with an Undo toast in place of a confirm: the toast puts it back exactly,
 *  list place, weekdays, reschedules and loop included (core/routines.ts routineSnapshot). */
export function deleteRoutineWithUndo(id: string) {
  const st = useStore.getState()
  const snap: RoutineSnap | null = routineSnapshot(st.S, id)
  if (!snap) return false
  editGymRecords((s: State) => {
    deleteRoutine(s, id)
  })
  useUI
    .getState()
    .toast(t('“{0}” gone.', snap.routine.name), { action: t('Undo'), onAction: () => undoDeleteRoutine(snap) })
  return true
}
export function undoDeleteRoutine(snap: RoutineSnap) {
  let ok = false
  editGymRecords((s: State) => {
    ok = restoreRoutine(s, snap)
  })
  // False when a sync brought it back first (another device's Undo, or its later edit).
  if (!ok) useUI.getState().toast(t('It’s already back.'))
  return ok
}

/** Takes a routine out of the loop (the edit-mode minus), with an Undo. The removal
 *  is the editor's own (`setSeq`), which may sweep the routine's future pins or roll a finished
 *  round over; so while the loop is still what the removal left, Undo puts the loop, the round and
 *  the swept pins back as they were. Once something else changed the loop, it just slots the
 *  routine back in at its old place, through the same save an edit uses. */
export function takeOutOfLoop(idOrAt: string | number, setSeq: (ids: string[]) => void, seq: string[], label: string) {
  // By position: a loop may hold a routine twice, or several rest days (#536). An id means its
  // first place, as before.
  const at = typeof idOrAt === 'number' ? idOrAt : seq.indexOf(idOrAt)
  if (at < 0 || at >= seq.length) return false
  const id = seq[at] as string
  const before = useStore.getState().S
  const change = changeLoop(() => setSeq(seq.filter((x, i) => i !== at)))
  const name = id === REST ? t('Rest day') : (before.routines.find((r: Routine) => r.id === id)?.name ?? id)
  useUI.getState().toast(t('“{0}” is out of the loop.', name), {
    action: t('Undo'),
    onAction: () => undoTakeOut({ id, at, label, ...change })
  })
  return true
}
// What the loop looked like right after a removal: the saved loop, the pass and the mode switch.
const loopMark = (S: State) => JSON.stringify([S.rotation ?? null, S.queue ?? null, S.scheduleMode ?? null])
/** Makes a change to the loop, and says what its Undo needs to put the loop back as it was. */
function changeLoop(change: () => void): LoopChange {
  const before = useStore.getState().S
  const snap = structuredClone({
    rotation: before.rotation ?? null,
    queue: before.queue ?? null,
    dayPlan: before.dayPlan ?? {},
    planSince: before.planSince ?? {}
  })
  change()
  const after = useStore.getState().S
  return { snap, mark: loopMark(after) }
}
/** Puts the loop back as it was, unless something else changed it since: then false, and nothing done. */
function putLoopBack(s: State, { snap, mark }: LoopChange) {
  if (loopMark(s) !== mark) return false
  s.rotation = snap.rotation
  s.queue = snap.queue
  const pins = Object.entries(snap.dayPlan).filter(([iso]) => s.dayPlan?.[iso] == null)
  if (!pins.length) return true
  s.dayPlan = { ...s.dayPlan, ...Object.fromEntries(pins) }
  const notes = Object.entries(snap.planSince).filter(([key]) => pins.some(([iso, id]) => key === `${iso}:${id}`))
  s.planSince = { ...s.planSince, ...Object.fromEntries(notes) }
  return true
}

/** "Start the loop over": throws the current round away and starts the saved loop again today, and
 *  nothing logged before counts for it (startNewPass). The round's progress is kept nowhere else,
 *  so it asks first, saying what goes, and has an Undo after. */
export function startLoopOver(first: string) {
  confirmSheet({
    title: t('Start the loop over?'),
    message: t(
      'This round ends here and a new one starts today, with {0} up next and nothing ticked off. Your logged workouts stay.',
      first
    ),
    confirmText: t('Start over'),
    onConfirm: () => {
      const change = changeLoop(() => useStore.getState().update((s: State) => startNewPass(s)))
      useUI.getState().toast(t('The loop starts over.'), {
        action: t('Undo'),
        onAction: () => {
          let ok = false
          useStore.getState().update((s: State) => {
            ok = putLoopBack(s, change)
          })
          if (!ok) useUI.getState().toast(t('Too late, the loop has changed since.'))
        }
      })
    }
  })
}

// Only a loop that is still this app's and still running gets a pass written. After "Fixed
// week", or with a coach's or planner's queue in charge, a new pass would quietly take over
// again, so the routine just goes back into the saved loop for the next time it starts.
function loopRunsHere(s: State, q: ReturnType<typeof queueOf>) {
  return scheduleModeOf(s) === 'rotation' && (!s.queue || (!!q && !!s.rotation && q.rotationId === s.rotation.id))
}

function putBackInSaved(s: State, id: string, at: number) {
  const seq = Array.isArray(s.rotation?.sequence) ? s.rotation.sequence : null
  if (!seq || !s.rotation) return
  if (id !== REST && isSimpleSequence(seq) && seq.includes(id)) return
  const next = seq.slice()
  next.splice(Math.min(at, next.length), 0, id)
  s.rotation = { ...s.rotation, sequence: next }
}

/** Undo of a take-out whose loop changed since: puts the routine back at its place. */
function putBackInLoop(s: State, id: string, at: number, label: string) {
  const q = queueOf(s)
  if (!loopRunsHere(s, q)) return putBackInSaved(s, id, at)
  const full = sequenceOf(s)
  const looped = full.length && !isSimpleSequence(full)
  const ids = looped ? full : (q?.ids ?? rotationIds(s))
  if (!looped && id !== REST && ids.includes(id)) return
  const next = ids.slice()
  next.splice(Math.min(at, next.length), 0, id)
  saveRotation(s, next, s.queue?.label || s.rotation?.label || label)
}

export function undoTakeOut({ id, at, label, ...change }: TakeOut) {
  if (id !== REST && !useStore.getState().S.routines.some(r => r.id === id)) {
    useUI.getState().toast(t('Too late, that one’s gone'))
    return false
  }
  const update = useStore.getState().update
  update(s => {
    if (!putLoopBack(s, change)) putBackInLoop(s, id, at, label)
  })
  return true
}

// The flash a row lands with when a swipe brought it (a duplicate, an undo): one per new value.
let flashSeq = 0

export default function Plan() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const workouts = useWorkouts()
  const update = useStore(s => s.update)
  const view = usePlanView()
  const setView = rememberPlanView

  const mode = scheduleModeOf(S)
  const queue = queueOf(S)
  // A planner's own queue is not this app's to switch off (its loop says "Externally managed").
  const external = !!queue && !(S.rotation && queue.rotationId === S.rotation.id)
  // Fixed week or rotation: the same switch as Settings' "How you train" (core/rotation.ts
  // chooseRotation / chooseFixedWeek), on the same keys. You pick it once, so it waits in the menu
  // (#367) and the line under the title says which one it is. Leaving a running loop asks first:
  // its progress goes, the loop itself and the weekdays stay. The Schedule shows what changed.
  const switchMode = () => {
    setView('schedule')
    if (mode === 'rotation') return backToFixedWeek(!!queue)
    update((s: State) => {
      chooseRotation(s)
    })
  }

  // The extras: one menu behind the header button, so the views below are only about the plan itself.
  const openMenu = (e: MouseEvent<HTMLButtonElement>) =>
    menuPopover(e.currentTarget, t('Lift options'), [
      // an icon each: the calendar is the history's, so programmes have the clipboard
      { icon: 'calendar', label: t('All workouts'), onClick: () => nav('/history', { state: { from: '/plan' } }) },
      {
        icon: 'history',
        label: t('Routine from a past workout'),
        disabled: !routineSources(workouts, 1).length,
        onClick: () => routineFromWorkoutSheet((id: string) => nav('/plan/r/' + id))
      },
      { icon: 'clipboard', label: t('Programmes'), onClick: () => nav('/plan/programmes') },
      !external && {
        icon: 'repeat',
        label: mode === 'rotation' ? t('Switch to a fixed week') : t('Switch to a rotation'),
        sub:
          mode === 'rotation' ? t('The same routines on the same weekdays') : t('Routines in a loop, whatever the day'),
        onClick: switchMode
      }
    ])

  // A running programme wrote the schedule below (core/programmes.ts); the strip says whose it is.
  const progChip = programmeChip(S)

  return (
    <div className="narrow plan">
      <div className="hdr">
        <div>
          <h1>{t('Lift')}</h1>
          <div className="sub">
            {view === 'exercises'
              ? libraryCountText(S)
              : mode === 'rotation'
                ? t('Your routines in a loop')
                : t('Your weekly routine')}
          </div>
        </div>
        <div className="hdr-actions">
          <button
            className="iconbtn"
            data-tour="plan-menu"
            onClick={openMenu}
            aria-label={t('Lift options')}
            aria-haspopup="dialog"
            title={t('Lift options')}
          >
            <Icon name="more" />
          </button>
        </div>
      </div>
      <Segmented
        className="plan-views"
        tour="plan-views"
        value={view}
        onChange={setView}
        options={[
          { value: 'schedule', label: t('Schedule') },
          { value: 'routines', label: t('Routines') },
          { value: 'exercises', label: t('Exercises') }
        ]}
      />
      {progChip && view !== 'exercises' && (
        <button type="button" className="prog-strip" onClick={() => nav('/plan/programmes')}>
          <Icon name="clipboard" />
          <span className="grow">{programmeById(S, S.programme?.id)?.name || t('Programme')}</span>
          <span className="tag acc">{progChip}</span>
        </button>
      )}
      {view === 'exercises' ? (
        <Suspense fallback={null}>
          <Library embedded />
        </Suspense>
      ) : view === 'routines' ? (
        <Routines S={S} nav={nav} />
      ) : (
        <Schedule S={S} update={update} nav={nav} mode={mode} />
      )}
    </div>
  )
}

/* ================================ Schedule ================================ */

// An empty routine, opened in its editor. From the Routines tab's header, and from the Schedule's
// empty state: "Build my own plan" on Home lands there, and it said "Make one" without a way to.
function newRoutine(nav: NavigateFunction) {
  // The second tap of a double tap: the first one's routine is already opening.
  if (globalThis.location?.hash.startsWith('#/plan/r/')) return
  const r: Routine = { id: uid(), name: t('New routine'), emoji: DEFAULT_GLYPH, ex: [] }
  editGymRecords((s: State) => {
    s.routines.push(r)
  })
  nav('/plan/r/' + r.id)
}

/** The places after the running part of a loop whose routine was trained already: the next one of each (core/rotation.ts). */
function aheadRows(S: State, seq: string[], seg: ReturnType<typeof segmentAt>): Set<number> {
  if (!seg) return new Set()
  return new Set(
    trainedAhead(S).map(id => {
      const later = seq.indexOf(id, seg.start + seg.ids.length)
      return later < 0 ? seq.indexOf(id) : later
    })
  )
}

/** The loop the Schedule edits, the pass running through it, and who owns it. */
function loopOf(S: State) {
  /* What it shows is the live pass when there is one, otherwise the saved sequence — S.rotation
     is only a definition, so the pass is the truth whenever it exists. */
  const liveQ = queueOf(S)
  // A loop with rest days or a routine twice (#536) is edited as the whole saved sequence; its
  // pass is only the running segment of it. A simple loop shows its pass, as it always has.
  const fullSeq = sequenceOf(S)
  const ownLoop = !liveQ || (!!S.rotation && liveQ.rotationId === S.rotation.id)
  const looped = ownLoop && fullSeq.length > 0 && !isSimpleSequence(fullSeq)
  const seq = looped ? fullSeq : (liveQ?.ids ?? rotationIds(S))
  const seg = looped && liveQ ? segmentAt(fullSeq, placeOfPass(S)) : null
  // A loop the app makes has no name of its own; a coach's week has.
  const seqLabel = liveQ?.label || S.rotation?.label || ''
  // Ownership, not presence: a planner's queue has no rotationId, or one that does not match the
  // saved rotation here — that's what makes it someone else's to write, not this app's.
  const managed = !!liveQ && !!S.rotation && liveQ.rotationId === S.rotation.id
  const external = !!liveQ && !managed
  const recovery = queueRecovery(S)
  const qv = liveQ ? queueView(S, todayISO()) : null
  return { liveQ, looped, seq, seg, seqLabel, external, recovery, qv, ahead: aheadRows(S, seq, seg) }
}
type Loop = ReturnType<typeof loopOf>
type Reorder = ReturnType<typeof useListReorder<HTMLDivElement>>

const routinesOn = (S: State, routines: Routine[], d: number) =>
  ([] as string[])
    .concat(weekDay(S, d) || [])
    .map(id => routines.find(x => x.id === id))
    .filter((r): r is Routine => !!r)

const stateWord = (item: QueueItem) =>
  item.state === 'pinned'
    ? fmtDate(item.on, true)
    : { done: t('Done'), next: t('Up next'), later: t('Later') }[item.state]

// Any routine, also one already in the loop (A → B → C → B), and rest days (#536).
function addToLoopSheet(seq: string[], routines: Routine[], setSeq: (ids: string[]) => void) {
  menuSheet({
    title: t('Add to the rotation'),
    items: [
      ...(seq.length
        ? [
            {
              icon: 'moon',
              label: t('Rest day'),
              sub: t('A day off before the next one'),
              onClick: () => setSeq([...seq, REST])
            }
          ]
        : []),
      ...routines.map(r => ({
        icon: glyphOf(r.emoji),
        label: r.name,
        sub: seq.includes(r.id) ? t('Already in the loop: adds it again') : undefined,
        onClick: () => setSeq([...seq, r.id])
      }))
    ]
  })
}

// The only path from a coach-written queue into a managed one: behind a confirmation that says
// what happens — the coach gives up control: this app owns the queue and refills it itself, and a
// later week written by the coach's app simply replaces it (the whole queue object, token and all).
// The rotation takes a name of its own here rather than the planner's (e.g. "US W1") — that
// name is this one pass's, and refillAfter would otherwise repeat it on every pass after it.
// A loop of your own saved here is overwritten by the adoption, so the confirm says so.
function adoptSheet(S: State, seq: string[], update: Update) {
  const ownSeq = S.rotation?.sequence || []
  const replacesOwn = ownSeq.length > 0 && (ownSeq.length !== seq.length || ownSeq.some((id, i) => id !== seq[i]))
  confirmSheet({
    title: t('Use this rotation?'),
    message:
      t(
        'Your coach gives up control of this week: ForkLift owns the queue from here on and repeats these sessions by itself once they are all done. A new week from the coach’s app would replace this rotation.'
      ) + (replacesOwn ? ' ' + t('Your own loop gets replaced.') : ''),
    confirmText: t('Use this rotation'),
    onConfirm: () => update((s: State) => saveRotation(s, seq, ''))
  })
}

function Schedule({ S, update, nav, mode }: { S: State; update: Update; nav: NavigateFunction; mode: string }) {
  const routines = useRoutines()
  const workouts = useWorkouts()
  const [editLoop, setEditLoop] = useState(false)
  /* The rotation editor (loopOf). Every edit writes straight through saveRotation: an edit IS the
     save (and, for a queue somebody else wrote, the adoption), so there is no half-edited state to
     lose. `since` and `startsOn` carry over, so progress already logged survives a reorder. */
  const L = loopOf(S)
  const { seq, seqLabel } = L

  const setSeq = (ids: string[]) =>
    update(s => {
      // Emptying the sequence, or leaving only rest days in it, stops the pass but stays on Rotation with an empty loop ('No rotation
      // yet'), so taking out the last routine to swap it for another never throws you onto the
      // weekday grid. Leaving the rotation is the ⋯ menu's job.
      if (ids.some(id => id !== REST)) saveRotation(s, ids, seqLabel)
      else {
        stopPass(s)
        if (s.rotation) s.rotation = { ...s.rotation, sequence: [] }
        s.scheduleMode = 'rotation'
      }
    })
  const loopReorder = useListReorder(seq.length, (from, to) => setSeq(moved(seq, from, to)))

  const ws = weekStartOf(S)
  const todayDow = weekdayOf(todayISO())

  return (
    <>
      <LiftCalendar />
      {!routines.length && <NoRoutines nav={nav} hasWorkouts={routineSources(workouts, 1).length > 0} />}

      {/* A queue payload that arrived unusable: a fix-up, shown whichever way you train. Giving it
        up also gives up S.scheduleMode='rotation', or the loop would sit there with no queue. */}
      {L.recovery && <RecoveryNote update={update} />}

      {mode === 'week' ? (
        <>
          <h4 className="sec">{t('This week')}</h4>
          <div className="list plan-week" data-tour="plan-week">
            {weekOrder(ws).map(d => (
              <DayRow key={d} d={d} rs={routinesOn(S, routines, d)} S={S} todayDow={todayDow} />
            ))}
          </div>
          <p className="sect-f">{t('Want two routines on one day? Tap the day and pick both.')}</p>
        </>
      ) : (
        <LoopView
          S={S}
          L={L}
          routines={routines}
          editLoop={editLoop}
          setEditLoop={setEditLoop}
          setSeq={setSeq}
          reorder={loopReorder}
          update={update}
          todayDow={todayDow}
        />
      )}

      {/* Weekly muscle volume is analysis: it moved to Stats, next to Muscle balance. Stats only
        shows that card once there is a routine, so the link waits for one too. */}
      {routines.length > 0 && (
        <Section className="plan-link">
          <Row
            icon="chart"
            iconTint="var(--indigo)"
            title={t('Weekly muscle volume')}
            subtitle={t('Now in Stats, next to Muscle balance')}
            accessory="chevron"
            onClick={() => nav('/stats?focus=weekly-volume')}
          />
        </Section>
      )}
    </>
  )
}

function NoRoutines({ nav, hasWorkouts }: { nav: NavigateFunction; hasWorkouts: boolean }) {
  return (
    <EmptyState className="plan-empty" icon="clipboard" title={t('No routines yet.')}>
      <Button variant="tinted" icon="plus" onClick={() => newRoutine(nav)}>
        {t('New routine')}
      </Button>
      {/* Workouts but no routines, an imported history mostly (#1010): start from those. */}
      {hasWorkouts && (
        <Button
          variant="plain"
          icon="history"
          onClick={() => routineFromWorkoutSheet((id: string) => nav('/plan/r/' + id))}
        >
          {t('From a past workout')}
        </Button>
      )}
    </EmptyState>
  )
}

function RecoveryNote({ update }: { update: Update }) {
  return (
    <div className="empty">
      {t('This rotation couldn’t be read. Another device may have written it.')}
      <div style={{ marginTop: 10 }}>
        <Button
          size="sm"
          variant="tinted"
          aria-label={t('Discard it')}
          onClick={() =>
            update((s: State) => {
              s.queue = null
              s.scheduleMode = 'week'
            })
          }
        >
          {t('Discard it')}
        </Button>
      </div>
    </div>
  )
}

// One weekday: what is on it at a glance, and a tap to change it (dayAssignSheet picks one
// routine, several for a combined day, or a rest day).
function DayRow({ d, rs, S, todayDow }: { d: number; rs: Routine[]; S: State; todayDow: number }) {
  return (
    <div className="item plan-day" data-day={d} aria-label={t(DAYN[d])} {...tappable(() => dayAssignSheet(d))}>
      <span className={'plan-day-n' + (d === todayDow ? ' today' : '')} aria-hidden="true">
        {t(DAYS[d])}
      </span>
      <span className={'lrow-i' + (rs.length ? '' : ' rest')}>
        <Icon name={rs.length ? glyphOf(rs[0]?.emoji) : 'moon'} />
      </span>
      <div className="grow">
        <div className="tt">{rs.length ? deriveSessionName(rs.map(r => r.name)) : t('Rest day')}</div>
        <div className="ss">
          {rs.length === 1
            ? exCount(rs[0]?.ex.length ?? 0)
            : rs.length
              ? routineCount(rs.length)
              : t('Tap to plan something')}
        </div>
      </div>
      {rs.length > 0 && <MiniBodyMap routines={rs} body={S.body} tour="plan-body" />}
      <Icon name="chevronRight" className="chev" />
    </div>
  )
}

interface LoopViewProps {
  S: State
  L: Loop
  routines: Routine[]
  editLoop: boolean
  setEditLoop: (on: boolean) => void
  setSeq: (ids: string[]) => void
  reorder: Reorder
  update: Update
  todayDow: number
}

function LoopView({ S, L, routines, editLoop, setEditLoop, setSeq, reorder, update, todayDow }: LoopViewProps) {
  const { seq, external } = L
  const takeOut = (at: number) => takeOutOfLoop(at, setSeq, seq, L.seqLabel)
  const addToSeq = () => addToLoopSheet(seq, routines, setSeq)
  // Edit is in sight (#586), and adding is in there too. The menu holds adding and starting over; the rows do
  // nothing on a hold or a swipe until Edit.
  const firstName = routines.find(r => r.id === seq.find(id => id !== REST))?.name ?? ''
  const openLoopMenu = (e: MouseEvent<HTMLButtonElement>) =>
    menuPopover(e.currentTarget, t('Loop options'), [
      { icon: 'plus', label: t('Add'), disabled: !routines.length, onClick: addToSeq },
      !!L.liveQ && {
        icon: 'reset',
        label: t('Start the loop over'),
        sub: t('A new round from {0}, today', firstName),
        onClick: () => startLoopOver(firstName)
      }
    ])
  const editing = editLoop && !external

  return (
    <div className="rotation">
      {seq.length > 0 && !external && <ComingDays S={S} />}
      <div className="row between plan-sec-h">
        <h4 className="sec">
          {(external && L.seqLabel) || t('The loop')}
          {external && (
            <span className="tag" style={{ marginInlineStart: 8 }}>
              {t('Externally managed')}
            </span>
          )}
        </h4>
        {/* A coach's own queue is read-only here: the one way to change what it holds is to
            adopt it first ("Use this rotation" below), never a tap on one of its rows. */}
        {!external && (
          <LoopActions
            empty={!seq.length}
            noRoutines={!routines.length}
            editLoop={editLoop}
            setEditLoop={setEditLoop}
            addToSeq={addToSeq}
            openLoopMenu={openLoopMenu}
          />
        )}
      </div>
      {seq.length > 0 && !editing && (
        <p className="sect-f loop-how">{t('Whenever you train, the next one not done comes up, whatever the day.')}</p>
      )}
      {seq.length ? (
        <div className="list plan-loop" ref={reorder.listRef}>
          {seq.map((id, i) => (
            <LoopRow
              key={L.looped ? i + ':' + id : id}
              L={L}
              id={id}
              i={i}
              routines={routines}
              editing={editing}
              reorder={reorder}
              takeOut={takeOut}
              body={S.body}
            />
          ))}
        </div>
      ) : (
        <div className="empty">
          {t(
            'No rotation yet. Add routines in the order you want to train them. The first one you haven’t logged stays up next.'
          )}
        </div>
      )}
      {seq.length > 0 && <p className="sect-f">{loopFootText(L, editing)}</p>}
      <div className="row" style={{ gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
        {external && (
          <Button
            size="sm"
            variant="tinted"
            aria-label={t('Use this rotation')}
            onClick={() => adoptSheet(S, seq, update)}
          >
            {t('Use this rotation')}
          </Button>
        )}
        {/* Rotation chosen and a loop saved, but no round running (it was stopped elsewhere). */}
        {!L.liveQ && !L.recovery && seq.length > 0 && (
          <Button
            size="sm"
            variant="tinted"
            icon="play"
            aria-label={t('Start the loop')}
            onClick={() => update((s: State) => startPass(s))}
          >
            {t('Start the loop')}
          </Button>
        )}
      </div>
      <BesideTheLoop S={S} seq={seq} routines={routines} todayDow={todayDow} />
    </div>
  )
}

function LoopActions({
  empty,
  noRoutines,
  editLoop,
  setEditLoop,
  addToSeq,
  openLoopMenu
}: {
  empty: boolean
  noRoutines: boolean
  editLoop: boolean
  setEditLoop: (on: boolean) => void
  addToSeq: () => void
  openLoopMenu: (e: MouseEvent<HTMLButtonElement>) => void
}) {
  return (
    <div className="row plan-sec-acts" style={{ gap: 6 }}>
      {empty ? (
        <Button
          size="sm"
          variant="tinted"
          icon="plus"
          aria-label={t('Add routine to the rotation')}
          disabled={noRoutines}
          onClick={addToSeq}
        >
          {t('Add')}
        </Button>
      ) : editLoop ? (
        <>
          <Button
            size="sm"
            variant="tinted"
            icon="plus"
            aria-label={t('Add a routine or a rest day')}
            disabled={noRoutines}
            onClick={addToSeq}
          >
            {t('Add')}
          </Button>
          <button className="plan-textbtn" onClick={() => setEditLoop(false)}>
            {t('Done')}
          </button>
        </>
      ) : (
        <>
          <button className="plan-textbtn" aria-label={t('Edit the loop')} onClick={() => setEditLoop(true)}>
            {t('Edit')}
          </button>
          <button
            className="iconbtn"
            onClick={openLoopMenu}
            aria-label={t('Loop options')}
            aria-haspopup="dialog"
            title={t('Loop options')}
          >
            <Icon name="more" />
          </button>
        </>
      )}
    </div>
  )
}

// In a loop with rests or repeats the pass is the running segment: only its rows have a state, the
// rest of the loop is still ahead, but for what was trained out of order.
function loopItemAt({ seg, qv, ahead }: Loop, i: number): QueueItem | null | undefined {
  if (!seg) return qv?.items[i]
  if (ahead.has(i)) return { state: 'done' }
  return i >= seg.start && i < seg.start + seg.ids.length ? qv?.items[i - seg.start] : null
}

function loopRowSub(item: QueueItem | null | undefined, rest: boolean, r: Routine | null | undefined) {
  if (item) return stateWord(item)
  if (rest) return t('A day off before the next one')
  return r ? exCount(r.ex.length) : ''
}

// A loop may hold a routine or a rest day more than once: its place tells them apart (P4).
const sayNameOf = (seq: string[], id: string, i: number, name: string) =>
  seq.filter(x => x === id).length > 1 ? `${i + 1}. ${name}` : name

const loopRowClass = (item: QueueItem | null | undefined, rest: boolean) =>
  'item rotation-row' + (item?.state === 'done' ? ' is-done' : '') + (rest ? ' is-rest' : '')

function LoopRow({
  L,
  id,
  i,
  routines,
  editing,
  reorder,
  takeOut,
  body
}: {
  L: Loop
  id: string
  i: number
  routines: Routine[]
  editing: boolean
  reorder: Reorder
  takeOut: (at: number) => void
  body: State['body']
}) {
  const { seq } = L
  const rest = id === REST
  const r = rest ? null : routines.find(x => x.id === id)
  const item = loopItemAt(L, i)
  const name = rest ? t('Rest day') : (r?.name ?? id)
  const sayName = sayNameOf(seq, id, i, name)
  return (
    <div
      data-reorder-row=""
      data-reorder-key={L.looped ? undefined : id}
      style={reorder.rowStyle(i)}
      {...(editing ? reorder.press(i) : {})}
      className={loopRowClass(item, rest)}
    >
      {editing && (
        <button
          className="plan-minus"
          aria-label={t('Remove {0}', said(sayName))}
          title={t('Remove')}
          onClick={() => takeOut(i)}
        >
          <Icon name="minus" />
        </button>
      )}
      <span className={'plan-order' + (item?.state === 'next' ? ' next' : '')}>
        {item?.state === 'done' ? <Icon name="check" /> : i + 1}
      </span>
      <span className={'lrow-i' + (rest ? ' rest' : '')}>
        <Icon name={rest ? 'moon' : glyphOf(r?.emoji)} />
      </span>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="tt">{name}</div>
        <div className="ss">{loopRowSub(item, rest, r)}</div>
      </div>
      {r && !rest && !editing && <MiniBodyMap routines={[r]} body={body} />}
      {editing && seq.length > 1 && (
        <button
          className="plan-handle"
          aria-label={t('Move {0}', said(sayName))}
          title={t('Drag to reorder')}
          {...reorder.handle(i)}
        >
          <Icon name="chevronsUpDown" />
        </button>
      )}
    </div>
  )
}

function loopFootText({ qv, looped, external }: Loop, editing: boolean) {
  const round = qv
    ? (qv.waiting
        ? looped
          ? t('Rest day. The loop goes on {0}.', fmtDate(qv.startsOn, true))
          : t('Next round starts {0}.', fmtDate(qv.startsOn, true))
        : t('{0} of {1} done this round.', qv.items.filter(i => i.state === 'done').length, qv.items.length)) + ' '
    : ''
  if (external) return qv?.complete ? t('Week complete, ask the coach') : round
  return (
    round +
    (editing
      ? t('Drag to reorder. Tap the minus to take one out.')
      : t('Training out of order? Tap + and pick another workout.'))
  )
}

/* The weekday routines ride along beside a loop (effectiveRoutineIds, history.ts) and feed the same
   tally (weekTally, queue.ts), so the days that still add one stay in sight; a day whose only
   routines are in the loop already adds nothing and is left out. A routine that is in the loop
   already is the loop's session, the same rule Home follows. */
function BesideTheLoop({
  S,
  seq,
  routines,
  todayDow
}: {
  S: State
  seq: string[]
  routines: Routine[]
  todayDow: number
}) {
  const extraRoutines = (d: number) => routinesOn(S, routines, d).filter(r => !seq.includes(r.id))
  const plannedDays = weekOrder(weekStartOf(S)).filter(d => extraRoutines(d).length)
  if (!plannedDays.length) return null
  return (
    <>
      <h4 className="sec">{t('Also on fixed days')}</h4>
      <div className="list plan-week">
        {plannedDays.map(d => (
          <DayRow key={d} d={d} rs={extraRoutines(d)} S={S} todayDow={todayDow} />
        ))}
      </div>
      <p className="sect-f">{t('These count on top of the loop. Tap a day to change or clear it.')}</p>
    </>
  )
}

/* ================================ Routines ================================ */

/**
 * One list of Plan's routines (all of them, the Favourites, or one folder) that a hold reorders
 * (lib/use-list-reorder.ts), the way every list in the app moves. A move puts the routine where
 * the one it was dropped on sits in S.routines, so the routines of other folders keep their place.
 */
function HeldRoutines({
  list,
  className,
  data,
  children
}: {
  list: Routine[]
  className: string
  data: Record<string, string | boolean | undefined>
  children: (r: Routine, canSwipe: () => boolean) => ReactNode
}) {
  const ids = list.map(r => r.id)
  const r = useListReorder(list.length, (from, to) =>
    editGymRecords((s: State) => {
      const a = s.routines.findIndex(x => x.id === ids[from]),
        b = s.routines.findIndex(x => x.id === ids[to])
      if (a < 0 || b < 0 || a === b) return
      const [m] = s.routines.splice(a, 1)
      if (m) s.routines.splice(b, 0, m)
    })
  )
  return (
    <div className={className} ref={r.listRef} {...data}>
      {list.map((x, i) => (
        <div key={x.id} data-reorder-row data-reorder-key={x.id} style={r.rowStyle(i)} {...r.press(i)}>
          {children(x, () => !r.lifted())}
        </div>
      ))}
    </div>
  )
}

/** One folder's routines in Edit: the minus deletes, the handle moves it inside its folder. */
function EditRoutines({
  list,
  sub,
  remove,
  folder
}: {
  list: Routine[]
  sub: (r: Routine) => string
  remove: (r: Routine) => void
  folder: string
}) {
  const ids = list.map(r => r.id)
  const r = useListReorder(list.length, (from, to) =>
    editGymRecords((s: State) => {
      const a = s.routines.findIndex(x => x.id === ids[from]),
        b = s.routines.findIndex(x => x.id === ids[to])
      if (a < 0 || b < 0 || a === b) return
      const [m] = s.routines.splice(a, 1)
      if (m) s.routines.splice(b, 0, m)
    })
  )
  return (
    <div className="list routine-list plan-routines is-editing" ref={r.listRef} data-folder={folder || undefined}>
      {list.map((x, i) => (
        <div
          key={x.id}
          data-reorder-row
          data-reorder-key={x.id}
          className="item plan-routine"
          style={r.rowStyle(i)}
          {...r.press(i)}
        >
          <button
            className="plan-minus"
            aria-label={t('Delete {0}', x.name)}
            title={t('Delete routine')}
            onClick={() => remove(x)}
          >
            <Icon name="minus" />
          </button>
          <span className="lrow-i">
            <Icon name={glyphOf(x.emoji)} />
          </span>
          <div className="grow">
            <div className="tt">{x.name}</div>
            <div className="ss">{sub(x)}</div>
          </div>
          {list.length > 1 && (
            <button
              className="plan-handle"
              aria-label={t('Move {0}', x.name)}
              title={t('Drag to reorder')}
              {...r.handle(i)}
            >
              <Icon name="chevronsUpDown" />
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

function Routines({ S, nav }: { S: State; nav: NavigateFunction }) {
  const [edit, setEdit] = useState(false)
  const [flash, setFlash] = useState<{ id: string; n: number } | null>(null)
  // Which folders are open on this device (lib/routine-folders.ts), keyed by lower-case name.
  const [openFolders, setOpenFolders] = useState<Record<string, boolean | undefined>>({})
  const toggleFolder = (f: string, open: boolean) => {
    setFolderOpen(f, open)
    setOpenFolders(o => ({ ...o, [f.toLowerCase()]: open }))
  }
  const swipe = workoutControls(S).swipeSets
  const routines = useRoutines()
  // The order of this list is the order of `S.routines`, and every other screen reads the same
  // array (the Start screen, the day sheets, the routine pickers), so moving a routine here moves
  // it everywhere (#142). A hold moves one, in Edit too (EditRoutines, HeldRoutines).

  const addRoutine = () => newRoutine(nav)
  // The same delete as RoutineEdit's "Delete routine" button (core/routines.ts), with an Undo in
  // place of its confirm (v1.3.11): the swipe and the edit-mode minus both land here.
  const remove = (r: Routine) => deleteRoutineWithUndo(r.id)
  // The swipe's other side: a copy right below the original, named the way "Copy routine" names
  // one, and staying on this list rather than opening it.
  const duplicate = (r: Routine) => {
    const copy = copyRoutine(r, t('Copy'))
    editGymRecords((s: State) => {
      const at = s.routines.findIndex(x => x.id === r.id)
      s.routines.splice(at < 0 ? s.routines.length : at + 1, 0, copy)
    })
    setFlash({ id: copy.id, n: ++flashSeq })
    // With its own Undo: the toast takes the place of any Undo still showing (one toast at a
    // time), so the newest swipe is at least the one you can take back.
    useUI.getState().toast(t('Copied as “{0}”.', copy.name), {
      action: t('Undo'),
      onAction: () => {
        editGymRecords((s: State) => {
          if (s.routines.some(x => x.id === copy.id)) deleteRoutine(s, copy.id)
        })
      }
    })
  }
  // The weekdays a routine is on, short, in the order the week runs. One of the running loop is on none.
  const order = weekOrder(weekStartOf(S))
  const inLoop = runningLoopIds(S)
  const daysOf = (id: string) =>
    (inLoop.has(id) ? [] : order)
      .filter(d => ([] as string[]).concat(weekDay(S, d) || []).includes(id))
      .map(d => t(DAYS[d]))
  // A routine a trainer assigned or changed says who (`_by`, from the cut upstream trainer feature).
  const sub = (r: Routine) => {
    const by = r._by as { kind?: string; name?: string } | undefined
    return [
      exCount(r.ex.length),
      daysOf(r.id).join(', '),
      by?.kind === 'trainer' && by.name ? t('from {0}', by.name) : null
    ]
      .filter(Boolean)
      .join(' · ')
  }

  return (
    <>
      <div className="row between plan-sec-h plan-routines-bar">
        {routines.length > 0 ? (
          <button className="plan-textbtn" aria-pressed={edit} onClick={() => setEdit(e => !e)}>
            {edit ? t('Done') : t('Edit')}
          </button>
        ) : (
          <span />
        )}
        <Button size="sm" variant="tinted" icon="plus" data-tour="plan-new" onClick={addRoutine}>
          {t('New routine')}
        </Button>
      </div>
      {routines.length ? (
        <>
          {edit
            ? // Edit keeps the folders (#1534): each one under its header, open and not folding while
              // you edit, a drag moving a routine within its folder as the hold does outside Edit.
              groupRoutines(routines).map(g => {
                if (!g.routines.length) return null
                const list = (
                  <EditRoutines key={'e' + g.folder} list={g.routines} sub={sub} remove={remove} folder={g.folder} />
                )
                if (!g.folder) return list
                return (
                  <div key={'ef' + g.folder} className="plan-folder-sect">
                    <div className="plan-folder is-static" role="heading" aria-level={4}>
                      <Icon name="folder" />
                      <span className="grow">{g.folder}</span>
                      <span className="n">{g.routines.length}</span>
                    </div>
                    {list}
                  </div>
                )
              })
            : // Starred routines first, under Favourites (#327, lib/routine-favs.ts): out of their
              // folder while starred, so each routine shows once. Edit still orders S.routines itself.
              favsThenFolders(routines).map(g => {
                if (!g.routines.length) return null
                const open = !g.folder || (openFolders[g.folder.toLowerCase()] ?? folderOpen(g.folder))
                const list = open && (
                  <HeldRoutines
                    key={'l' + (g.fav ? '*' : g.folder)}
                    list={g.routines}
                    className="list routine-list plan-routines"
                    data={{ 'data-folder': g.folder || undefined, 'data-favs': g.fav || undefined }}
                  >
                    {(r, canSwipe) => {
                      const row = (
                        <div className="item plan-routine" {...tappable(() => nav('/plan/r/' + r.id))}>
                          <span className="lrow-i">
                            <Icon name={glyphOf(r.emoji)} />
                          </span>
                          <div className="grow">
                            <div className="tt">
                              {isFavRoutine(r) && <Icon name="starFill" className="fav-star" />}
                              {r.name}
                            </div>
                            <div className="ss">{sub(r)}</div>
                          </div>
                          <MiniBodyMap routines={[r]} body={S.body} />
                          <Icon name="chevronRight" className="chev" />
                        </div>
                      )
                      // Swipe (v1.3.11, Settings → Swipe actions): toward the start deletes with an Undo,
                      // toward the end duplicates. Edit's minus and the routine's own page stay the way in
                      // for a keyboard and a screen reader.
                      return swipe ? (
                        <SwipeRow
                          className="swrow-item"
                          copyLabel={t('Duplicate')}
                          deleteName={t('Delete {0}', said(r.name))}
                          copyName={nameIn(r.name, t('Duplicate'))}
                          onDelete={() => remove(r)}
                          onCopy={() => duplicate(r)}
                          canSwipe={canSwipe}
                          flash={flash?.id === r.id ? flash.n : 0}
                        >
                          {row}
                        </SwipeRow>
                      ) : (
                        row
                      )
                    }}
                  </HeldRoutines>
                )
                if (g.fav)
                  return (
                    <div key="favs" className="plan-folder-sect plan-favs">
                      <h4 className="sec plan-favs-h">
                        <Icon name="starFill" className="fav-star" />
                        {t('Favourites')}
                      </h4>
                      {list}
                    </div>
                  )
                if (!g.folder) return list
                // A folder's header folds its routines away; where it was left is remembered here.
                return (
                  <div key={'f' + g.folder} className="plan-folder-sect">
                    <button
                      type="button"
                      className="plan-folder"
                      aria-expanded={open}
                      onClick={() => toggleFolder(g.folder, !open)}
                    >
                      <Icon name="folder" />
                      <span className="grow">{g.folder}</span>
                      <span className="n">{g.routines.length}</span>
                      <Icon name="chevronRight" className="chev" />
                    </button>
                    {list}
                  </div>
                )
              })}
          <p className="sect-f">
            {edit
              ? t('Drag to reorder. Tap the minus to delete.')
              : t('Tap a routine to edit it, or hold it to move it. Delete is behind Edit.')}
          </p>
        </>
      ) : (
        <>
          <EmptyState icon="clipboard" title={t('No routines yet.')}>
            <Button variant="tinted" icon="plus" onClick={() => newRoutine(nav)}>
              {t('New routine')}
            </Button>
          </EmptyState>
        </>
      )}
    </>
  )
}
