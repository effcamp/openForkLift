import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.ts'
import { useMeasurements, useRoutines, useWeighIns, useWorkouts } from '../store/gym-records.ts'
import { effectiveRoutineIds, lastBW } from '@forklift/core/history'
import { fmtNum, fmtDate, todayISO, weekStartOf, DAYS, DAYN } from '@forklift/core/format'
import { t, tn, dateLocale } from '@forklift/core/i18n'
import {
  bwSheet,
  goalSheet,
  dayOverrideSheet,
  calendarSheet,
  bwDeltaColor,
  weighInsSheet,
  workoutDetailSheet
} from '../sheets.tsx'
import { startEasy, startOrPreview, startPickerSheet, startShort } from '../components/StartSheets.tsx'
import { daySessionsStatus } from '../lib/day-sessions.ts'
import { rememberPlanView } from '../lib/plan-view.ts'
import { deriveSessionName } from '../lib/session-merge.ts'
import LineChart from '../components/LineChart.tsx'
import Icon from '../components/Icon.tsx'
import CardHead from '../components/CardHead.tsx'
import MiniBodyMap from '../components/MiniBodyMap.tsx'
import { queueOf, weekTally, pinState } from '@forklift/core/queue'
import { nextUp, todaysRoutineIds, type NextUp } from '@forklift/core/next-up'
import { daysOfLoop } from '@forklift/core/coming-days'
import { workoutsLeft } from '@forklift/core/week-left'
import { WeeklySetsHomeLine } from '../components/WeeklySets.tsx'
import { rotationIds, scheduleModeOf } from '@forklift/core/rotation'
import { canRestOn, plannedWithoutRest, setDayPlan } from '@forklift/core/rest-day'
import { useConnectionTrouble } from '../components/SyncBanner.tsx'
import { Button } from '../components/ui.tsx'
import { tappable } from '../lib/use-sheet-keyboard.ts'
import { useUI } from '../store/useUI.ts'
import { glyphOf } from '../lib/glyphs.ts'
import { dayNoteOf } from '@forklift/core/day-notes'
import { weighInAt } from '@forklift/core/bodyweight'
import { bodyFatBeside } from '../lib/body-fat.ts'
import WeightRate from '../components/WeightRate.tsx'
import { programmeChip } from '@forklift/core/programmes'
import { DeloadCard } from '../components/DeloadCard.tsx'
import RecoveryHint from '../components/RecoveryHint.tsx'
import { isOn } from '@forklift/core/modules'
import { Arranged, CustomizeLink } from '../components/PageLayout.tsx'
import DailyCheckinCard from '../components/DailyCheckinCard.tsx'
import DailyFormCard from '../components/DailyFormCard.tsx'
import WalkCard from '../components/WalkCard.tsx'
import UpdateCard from '../components/UpdateCard.tsx'
import FoodHome, { foodOnHome } from '../components/FoodHome.tsx'
import { weightTrendPoints } from '../lib/weight-trend.ts'
import type { Routine, State, Workout } from '@forklift/core/model'
import { addDays, startOfWeek, weekdayOf } from '@forklift/core/time'

/** One weigh-in (S.bodyweight). */
interface WeighIn {
  d: string
  w: number
  t?: number
  ins?: unknown
}

const DONE_TAG = { color: 'var(--green)', background: 'color-mix(in srgb,var(--green) 16%,transparent)' }

// Home = what to do now + a quick glance. Deep charts & history live in Stats.
export default function Home() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  // The banner switched off and the sync stuck: a dot on the gear (Settings → Show connection status).
  const trouble = useConnectionTrouble()
  const [weekOffset, setWeekOffset] = useState(0)
  const today = new Date()
  const on = (id: string) => isOn(S, id)

  return (
    <div className="narrow">
      <div className="hdr">
        <div>
          <h1>{user ? t('Hi {0}', user.name) : 'ForkLift'}</h1>
          <div className="sub">
            {today.toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' })}
          </div>
        </div>
        <button
          className="iconbtn"
          data-tour="settings-gear"
          onClick={() => nav('/settings')}
          aria-label={trouble ? t('Settings') + ', ' + t('Connection problem') : t('Settings')}
        >
          <Icon name="gear" />
          {trouble && <span className="tab-dot" aria-hidden="true" />}
        </button>
      </div>

      <UpdateCard />

      {/* The week opens its calendar from its text (CardHead open); the weekly-sets line is a
        button of its own beside it, not inside a card that is a button. */}
      {/* The cards are yours to arrange: Customize at the end of the page
        (components/PageLayout.tsx). Each keeps its own rule for when it has something to say. */}
      <Arranged
        page="home"
        S={S}
        items={[
          {
            id: 'today',
            node: <TodayCard S={S} weekOffset={weekOffset} setWeekOffset={setWeekOffset} />
          },
          // The daily check-in, switched in Settings → Workout; it folds into one line once answered.
          { id: 'howtoday', node: <DailyCheckinCard S={S} /> },
          // What has rested and what is still recovering, kindly (lib/recovery-hint.ts).
          { id: 'recovery', node: on('health') && <RecoveryHint S={S} /> },
          // A walk another app saved, to add or to refuse (lib/walks.ts).
          { id: 'walks', node: on('health') && <WalkCard S={S} /> },
          // A deload week now or next, or a lighter week suggested (core/deload-cycle.ts).
          { id: 'deload', node: <DeloadCard S={S} /> },
          // Jump to the gym check-in cards (QR membership codes). Shown here as a quick tap on
          // arrival at the gym; folds away per user via the "Gym check-in" switch in Settings.
          {
            id: 'checkin',
            node: on('checkin') && (
              <div className="card tap-host checkin-card">
                <CardHead
                  icon="qr"
                  tint="var(--blue)"
                  eyebrow={t('At the gym')}
                  title={t('Check in')}
                  open={{ onClick: () => nav('/checkin') }}
                  action={<Icon name="chevronRight" className="chev" />}
                />
              </div>
            )
          },
          // Last night's and today's vitals, compact; the insights stay in Stats (#241).
          {
            id: 'dailyform',
            node: on('health') && <DailyFormCard S={S} compact onOpen={() => void nav('/stats')} />
          },
          { id: 'bodyweight', node: on('body') && <BodyWeightCard S={S} /> },
          // Today's food from the diary, against the day's targets (components/FoodHome.tsx).
          { id: 'food', node: foodOnHome() && <FoodHome /> },
          // This week against the plan, and the month calendar of planned and trained days behind it.
          { id: 'week', node: <WeekCard S={S} /> }
        ]}
      />
      <CustomizeLink page="home" />
    </div>
  )
}

/** The seven days of the shown week, each with its dot, and the arrows to move a week. */
function WeekStrip({
  S,
  weekOffset,
  setWeekOffset,
  workouts
}: {
  S: State
  weekOffset: number
  setWeekOffset: (fn: (w: number) => number) => void
  workouts: Workout[]
}) {
  const ws = weekStartOf(S)
  // The first day of the shown week. Named for the role, not for Monday — which day that is
  // is the setting.
  const wkStart = addDays(startOfWeek(todayISO(), ws), weekOffset * 7)
  const doneDays = new Set(workouts.map((w: Workout) => w.d))
  const strip = []
  for (let i = 0; i < 7; i++) {
    const iso = addDays(wkStart, i)
    strip.push(
      <div key={i} className={'wday' + (iso === todayISO() ? ' today' : '')} {...tappable(() => dayOverrideSheet(iso))}>
        <div className="lbl">{t(DAYS[weekdayOf(iso)])}</div>
        <div className="num">{+iso.slice(8)}</div>
        <div className={'dot' + dayDot(S, iso, doneDays)} />
      </div>
    )
  }
  const wkLabel = weekOffset === 0 ? t('This week') : `${fmtDate(wkStart)} – ${fmtDate(addDays(wkStart, 6))}`
  return (
    <div className="today-week">
      <div className="row between" style={{ marginBottom: 8 }}>
        <button
          className="iconbtn"
          style={{ width: 30, height: 30, fontSize: 'var(--fs-subhead)' }}
          onClick={() => setWeekOffset(w => w - 1)}
          aria-label={t('Previous week')}
        >
          <Icon name="chevronLeft" />
        </button>
        <div className="small muted" style={{ fontWeight: 500 }}>
          {wkLabel}
        </div>
        <button
          className="iconbtn"
          style={{ width: 30, height: 30, fontSize: 'var(--fs-subhead)' }}
          onClick={() => setWeekOffset(w => w + 1)}
          aria-label={t('Next week')}
        >
          <Icon name="chevronRight" />
        </button>
      </div>
      <div className="week">{strip}</div>
    </div>
  )
}

function dayDot(S: State, iso: string, doneDays: Set<string>) {
  const eff = effectiveRoutineIds(S, iso).length > 0,
    ovr = S.dayPlan?.[iso] !== undefined
  // A day off with a note (#261) reads as excused, not as a plan that went by.
  if (doneDays.has(iso)) return ' done'
  if (dayNoteOf(S, iso)) return ' noted'
  if (ovr && eff) return ' ovr'
  return eff ? ' plan' : ''
}

// The last session logged for today, if any — what the row reports instead of asking you to start
// the one you already did. Last wins, so a second session names itself. Only once today's plan is
// covered, though: a freestyle session on a planned day leaves the row offering what is still to
// do. A queue session is never "covered" by an earlier workout: one that was trained today is no
// longer among today's (core/next-up.ts).
function doneTodayOf(S: State, todayRoutines: Routine[], loggedToday: Workout[]) {
  const queueIds = queueOf(S)?.ids ?? []
  const coveredToday = (id: string) =>
    !queueIds.includes(id) &&
    loggedToday.some((w: Workout) => (Array.isArray(w.routineIds) ? w.routineIds : [w.routineId]).includes(id))
  return (todayRoutines.every(r => coveredToday(r.id)) && loggedToday.at(-1)) || null
}

// Today as a rest day, until you change your mind (core/rest-day.ts). In a rotation the session
// stays next; on fixed weekdays today's is passed over.
function restToday(S: State, rotating: boolean, todayName: string) {
  const iso = todayISO()
  const was = S.dayPlan?.[iso]
  useStore.getState().update(s => setDayPlan(s, iso, 'rest'))
  useUI.getState().toast(rotating ? t('Rest day. {0} stays up next.', todayName) : t('Rest day. Enjoy it.'), {
    action: t('Undo'),
    onAction: () => useStore.getState().update(s => setDayPlan(s, iso, was))
  })
}
const trainAfterAll = () => useStore.getState().update(s => setDayPlan(s, todayISO(), undefined))

function doneRowsOf(S: State, splitDay: boolean, doneToday: Workout | null, loggedToday: Workout[]) {
  if (S.active || splitDay || !doneToday || loggedToday.length <= 1) return null
  return [...loggedToday].sort((a, b) => (a.start || 0) - (b.start || 0))
}

// Today first, what comes after it in one small line, and the week's days under that on fixed weekdays (#601). The
// loop itself, its order and its round are Lift's to show. With the welcome card under it while there is no routine
// yet. First on the page until the person moves it (Customize).
function TodayCard({
  S,
  weekOffset,
  setWeekOffset
}: {
  S: State
  weekOffset: number
  setWeekOffset: (fn: (w: number) => number) => void
}) {
  const nav = useNavigate()
  const workouts = useWorkouts()
  const routines = useRoutines()
  // A weekday can hold several routines. `todayRoutines` is the whole day; the derived session name joins them (§9).
  const todayIds = todaysRoutineIds(S)
  const todayRoutines = todayIds.flatMap(id => routines.find(r => r.id === id) ?? [])
  const loggedToday = workouts.filter((w: Workout) => w.d === todayISO())
  const doneToday = doneTodayOf(S, todayRoutines, loggedToday)
  const rotating = scheduleModeOf(S) === 'rotation'
  const left = workoutsLeft(S, todayISO())
  // Once today is done, a tap opens what you did (Discord), and a second session is one more
  // tap from there (Start another session) instead of starting the routine over by accident.
  const againOpts = () => (todayIds.length ? { again: () => startOrPreview(todayIds) } : {})
  const progChip = programmeChip(S)
  // A weekday trained separately (#908): each of its sessions gets a row of its own, with
  // its own Start and its own Done. Only while nothing runs; a running one is the row then.
  const sessions = daySessionsStatus(S, todayISO())
    .map(x => ({
      ...x,
      ids: x.ids.filter(id => todayIds.includes(id)),
      routines: x.routines.filter(r => todayIds.includes(r.id))
    }))
    .filter(x => x.routines.length)
  const apartSessions = S.active ? [] : sessions
  const splitDay = apartSessions.length > 1
  // The session there is still to do today, for the buttons that change it.
  const due = doneToday ? undefined : sessions.find(x => !x.done && x.routines.some(r => (r.ex || []).length))
  // Two or more sessions done today (#1538): each gets its row, in the order you did them, and
  // opens its own workout. The row used to name only the last one, so the first looked lost.
  const doneRows = doneRowsOf(S, splitDay, doneToday, loggedToday)
  const next = nextUp(S)

  return (
    <>
      <div className="card today-card">
        {/* A running programme (core/programmes.ts) wrote this week's plan: where it stands, one tap from its screen. */}
        {progChip && (
          <button type="button" className="chip ichip prog-chip" onClick={() => nav('/plan/programmes')}>
            <Icon name="clipboard" />
            <span>{progChip}</span>
          </button>
        )}
        <div className="today-head">
          <h2>{t('Today')}</h2>
          {/* The week's plan as a countdown (#753, core/week-left.ts): "2 of 4 left this week". */}
          {left && (
            <span className={'wkleft' + (left.left > 0 ? '' : ' done')}>
              {left.left > 0
                ? tn('{0} of {1} left this week', '{0} of {1} left this week', left.left, left.of)
                : t('All done this week')}
            </span>
          )}
        </div>
        {/* Once today's session is logged the row stops asking for it (issue #4). An in-progress
          session still wins: that one is happening right now. Tapping a done row opens that
          workout, with Start another session there for a second one. */}
        {splitDay ? (
          apartSessions.map((x, i) => (
            <SplitRow key={x.ids.join('+')} x={x} i={i} of={apartSessions.length} body={S.body} />
          ))
        ) : doneRows ? (
          doneRows.map((w, i) => (
            <DoneRow key={w.id} w={w} i={i} of={doneRows.length} open={() => workoutDetailSheet(w, againOpts())} />
          ))
        ) : (
          <TodayRow S={S} todayRoutines={todayRoutines} doneToday={doneToday} anyPlan={!!next} againOpts={againOpts} />
        )}
        {next && <NextUpLine S={S} next={next} />}
        {rotating && !queueOf(S) && <LoopNotRunning S={S} />}
        {/* The row starts today's plan in one tap, which is the whole problem when you want something
          else: the start picker (a freestyle session, and your other routines) is behind this door,
          and it starts nothing on its own. Lift's + has it too. */}
        {!S.active && (
          <TodayActions
            S={S}
            rotating={rotating}
            todayName={todayRoutines.map(r => r.name).join(' + ')}
            due={due?.ids ?? null}
            trained={loggedToday.length > 0}
          />
        )}
        {!rotating && <WeekStrip S={S} weekOffset={weekOffset} setWeekOffset={setWeekOffset} workouts={workouts} />}
      </div>

      {!routines.length && !S.active && (
        <div className="card">
          <CardHead icon="calendar" title={t('Welcome!')} />
          <Button variant="primary" icon="clipboard" onClick={() => nav('/plan')}>
            {t('Build my own plan')}
          </Button>
        </div>
      )}
    </>
  )
}

/** A loop was chosen, and none runs: nothing built yet, or it was stopped. */
function LoopNotRunning({ S }: { S: State }) {
  const openSchedule = useOpenSchedule()
  return (
    <div className="today-noloop small muted">
      {rotationIds(S).length ? t('Your loop is not running.') : t('Your loop has no routines yet.')}
      <Button size="sm" variant="tinted" onClick={openSchedule}>
        {t('Set up on Lift')}
      </Button>
    </div>
  )
}

/** Lift's Schedule: the coming days, the loop and its round, or the week. */
function useOpenSchedule() {
  const nav = useNavigate()
  return () => {
    rememberPlanView('schedule')
    nav('/plan')
  }
}

function dayWord(iso: string) {
  if (iso === todayISO()) return t('today')
  if (iso === addDays(todayISO(), 1)) return t('tomorrow')
  // A week from now has today's own weekday, so from there on the date goes with it.
  return iso < addDays(todayISO(), 7) ? t(DAYN[weekdayOf(iso)]).slice(0, 3) : fmtDate(iso, true)
}

/** What comes after today, in one small line; the whole of it is on Lift. */
function NextUpLine({ S, next }: { S: State; next: NextUp }) {
  const openSchedule = useOpenSchedule()
  const name = deriveSessionName(next.ids.map(id => S.routines.find(r => r.id === id)?.name ?? id))
  return (
    <button type="button" className="next-up" onClick={openSchedule}>
      <span className="next-up-l">{t('Next up')}</span>
      <span className="next-up-w">{next.iso ? name + ' · ' + dayWord(next.iso) : name}</span>
      <Icon name="chevronRight" className="chev" />
    </button>
  )
}

function TodayActions({
  S,
  rotating,
  todayName,
  due,
  trained
}: {
  S: State
  rotating: boolean
  todayName: string
  /** Today's session, while there is one to do. */
  due: string[] | null
  trained: boolean
}) {
  const canRest = !!todayName && canRestOn(S, todayISO())
  const behindRest = plannedWithoutRest(S, todayISO())
  return (
    <div className="today-acts">
      <Button size="sm" variant="ghost" className="dim" icon={due ? 'swap' : 'play'} onClick={startPickerSheet}>
        {due ? t('Choose a different workout') : trained ? t('Start another workout') : t('Start a workout')}
      </Button>
      {due && (
        <Button size="sm" variant="ghost" className="dim" icon="stopwatch" onClick={() => startShort(due)}>
          {t('Short on time')}
        </Button>
      )}
      {due && (
        <Button size="sm" variant="ghost" className="dim" icon="gauge" onClick={() => startEasy(due)}>
          {t('Easy session')}
        </Button>
      )}
      {/* A day off, and back again: the plan waits behind it (core/rest-day.ts). */}
      {canRest ? (
        <Button size="sm" variant="ghost" className="dim" icon="moon" onClick={() => restToday(S, rotating, todayName)}>
          {t('Rest today')}
        </Button>
      ) : (
        behindRest.length > 0 && (
          <Button size="sm" variant="tinted" icon="reset" onClick={trainAfterAll}>
            {t('Train after all')}
          </Button>
        )
      )}
    </div>
  )
}

type ApartSession = ReturnType<typeof daySessionsStatus>[number]

function SplitRow({ x, i, of, body }: { x: ApartSession; i: number; of: number; body: State['body'] }) {
  const name = deriveSessionName(x.routines.map(r => r.name))
  return (
    <div
      className="today-row today-split"
      data-tour={i ? undefined : 'today'}
      {...tappable(() => startOrPreview(x.ids))}
    >
      <div className="row" style={{ gap: 9, minWidth: 0 }}>
        <span className="lrow-i" style={{ background: x.done ? 'var(--surface-3)' : 'var(--acc)' }}>
          <Icon
            name={x.done ? 'checkCircle' : glyphOf(x.routines[0]?.emoji)}
            style={x.done ? { color: 'var(--green)' } : undefined}
          />
        </span>
        <div style={{ minWidth: 0 }}>
          <div className="lbl2">{t('{0} of {1}', String(i + 1), String(of))}</div>
          <div className="ttl">{name}</div>
        </div>
      </div>
      {x.done ? (
        <span className="tag" style={DONE_TAG}>
          {t('Done')}
        </span>
      ) : (
        <span className="row" style={{ gap: 8 }}>
          <MiniBodyMap routines={x.routines} body={body} />
          <span className="tag acc">{t('Start')}</span>
        </span>
      )}
    </div>
  )
}

function DoneRow({ w, i, of, open }: { w: Workout; i: number; of: number; open: () => void }) {
  return (
    <div className="today-row today-split" data-tour={i ? undefined : 'today'} {...tappable(open)}>
      <div className="row" style={{ gap: 9, minWidth: 0 }}>
        <span className="lrow-i" style={{ background: 'var(--surface-3)' }}>
          <Icon name="checkCircle" style={{ color: 'var(--green)' }} />
        </span>
        <div style={{ minWidth: 0 }}>
          <div className="lbl2">{t('{0} of {1}', String(i + 1), String(of))}</div>
          <div className="ttl">{w.name || t('Workout')}</div>
        </div>
      </div>
      <span className="tag" style={DONE_TAG}>
        {t('Done')}
      </span>
    </div>
  )
}

/** What the today row is about: a session running, one done, one planned, or a rest day. */
type TodayState = 'active' | 'done' | 'planned' | 'rest'

function todayStateOf(S: State, doneToday: Workout | null, routine: Routine | null): TodayState {
  if (S.active) return 'active'
  if (doneToday) return 'done'
  return routine ? 'planned' : 'rest'
}

function todayIcon(st: TodayState, editingSaved: boolean, routine: Routine | null, resting: boolean) {
  if (st === 'active') return editingSaved ? 'pencil' : 'play'
  if (st === 'done') return 'checkCircle'
  if (st === 'planned') return glyphOf(routine?.emoji)
  return resting ? 'moon' : 'calendar'
}

function todayTitle(S: State, st: TodayState, doneToday: Workout | null, routines: Routine[], resting: boolean) {
  if (st === 'active') return S.active?.name
  if (st === 'done') return doneToday?.name || t('Workout')
  if (st === 'planned') return routines.map(r => r.name).join(' + ')
  return resting ? t('Rest day') : t('Nothing planned')
}

function TodayRow({
  S,
  todayRoutines,
  doneToday,
  anyPlan,
  againOpts
}: {
  S: State
  todayRoutines: Routine[]
  doneToday: Workout | null
  /** Something comes after today. */
  anyPlan: boolean
  againOpts: () => object
}) {
  const nav = useNavigate()
  const routine = todayRoutines[0] || null
  const st = todayStateOf(S, doneToday, routine)
  // A fulfilled pin (a coach session pinned to today and since done) reads as no override. A day of a loop that
  // was set by hand is no change of a plan, so it says nothing.
  const todayOvr =
    !daysOfLoop(S) &&
    S.dayPlan?.[todayISO()] !== undefined &&
    pinState(S, S.dayPlan[todayISO()], todayISO(), todayISO()) !== 'done'
  // An open editor on a saved workout (lib/session-edit.ts) holds S.active too, but it is not a
  // session in progress: the row takes you back to it as an edit, the way the tab bar does.
  const editingSaved = !!S.active?.editingWorkoutId
  // With no plan at all there is nothing this day is a rest from.
  const resting = anyPlan || S.dayPlan?.[todayISO()] === 'rest'
  const onToday = () => {
    if (S.active) nav('/workout')
    else if (doneToday) workoutDetailSheet(doneToday, againOpts())
    else startOrPreview(todayRoutines.map(r => r.id))
  }
  // A day off has nothing to open: the button under it starts a workout.
  return (
    <div
      className={'today-row' + (st === 'rest' ? ' is-rest' : '')}
      data-tour="today"
      {...(st === 'rest' ? {} : tappable(onToday))}
    >
      <div className="row" style={{ gap: 9, minWidth: 0 }}>
        <span
          className="lrow-i"
          style={{
            background: st === 'active' ? 'var(--orange)' : st === 'planned' ? 'var(--acc)' : 'var(--surface-3)',
            // the rest day's moon on the grey square: white on #e3e3e8 vanished in the light theme
            ...(st === 'rest' ? { color: 'var(--label-2)' } : {})
          }}
        >
          <Icon
            name={todayIcon(st, editingSaved, routine, resting)}
            style={st === 'done' ? { color: 'var(--green)' } : undefined}
          />
        </span>
        <div style={{ minWidth: 0 }}>
          <div className="ttl">
            {todayTitle(S, st, doneToday, todayRoutines, resting)}
            {todayOvr && st === 'planned' ? ' · ' + t('rescheduled') : ''}
          </div>
        </div>
      </div>
      <TodayTag st={st} editingSaved={editingSaved} todayRoutines={todayRoutines} body={S.body} />
    </div>
  )
}

function TodayTag({
  st,
  editingSaved,
  todayRoutines,
  body
}: {
  st: TodayState
  editingSaved: boolean
  todayRoutines: Routine[]
  body: State['body']
}) {
  if (st === 'active')
    return (
      <span
        className="tag"
        style={{ color: 'var(--orange-ink)', background: 'color-mix(in srgb,var(--orange) 16%,transparent)' }}
      >
        {editingSaved ? t('Edit') : t('Resume')}
      </span>
    )
  if (st === 'done')
    return (
      <span className="tag" style={DONE_TAG}>
        {t('Done')}
      </span>
    )
  if (st === 'planned')
    return (
      <span className="row" style={{ gap: 8 }}>
        <MiniBodyMap routines={todayRoutines} body={body} />
        <span className="tag acc">{t('Start')}</span>
      </span>
    )
  return null
}

function BodyWeightCard({ S }: { S: State }) {
  const bw = lastBW(S)
  const weighIns = useWeighIns()
  const measurements = useMeasurements()
  const prevBW = weighIns.length > 1 ? weighIns[weighIns.length - 2] : null
  const delta = bw && prevBW ? (bw.w ?? 0) - (prevBW.w ?? 0) : null
  const bwPoints = (weighIns as WeighIn[]).slice(-30).map(b => ({ t: weighInAt(b), y: b.w, d: b.d, ins: b.ins }))
  const bwTrend = useMemo(() => weightTrendPoints(weighIns as WeighIn[]).slice(-30), [weighIns])
  const fatPoints = bodyFatBeside(bwPoints, measurements, S.bodyComp)
  return (
    <div className="card">
      {/* one trailing action, Log; the goal lives with the goal line and the weigh-ins below (P2) */}
      <CardHead
        icon="scale"
        tint="var(--teal)"
        title={t('Body weight')}
        className="bw-head"
        action={
          <Button size="sm" icon="plus" onClick={() => bwSheet()}>
            {t('Log')}
          </Button>
        }
      />
      {bw ? (
        <>
          <div className="row" style={{ gap: 8, alignItems: 'baseline' }}>
            <div className="big">
              {fmtNum(bw.w)}{' '}
              <span className="muted" style={{ fontSize: 'var(--fs-callout)' }}>
                {S.unit}
              </span>
            </div>
            {/* only when it actually moved — an unchanged weight used to read as "− 0" */}
            {!!delta && (
              <span className="small row" style={{ gap: 2, fontWeight: 500, color: bwDeltaColor(delta, bw.w) }}>
                <Icon name={delta > 0 ? 'arrowUp' : 'arrowDown'} style={{ fontSize: 'var(--fs-caption)' }} />
                {fmtNum(Math.abs(delta))}
              </span>
            )}
            <span className="dim small" style={{ marginInlineStart: 'auto' }}>
              {fmtDate(bw.d, true)}
            </span>
          </div>
          {S.targetW && <GoalLine S={S} w={bw.w ?? 0} />}
          <div className="chart" style={{ marginTop: 8 }}>
            <LineChart
              points={bwPoints}
              trend={bwTrend}
              h={130}
              unit={S.unit}
              goal={S.targetW}
              right={
                fatPoints.length
                  ? { points: fatPoints, color: 'var(--fat-line)', unit: '%', label: t('Body fat') }
                  : null
              }
              ariaLabel={fatPoints.length ? t('Body weight and body fat') : t('Body weight')}
            />
          </div>
          {/* the weekly rate and, with one set, how it sits in its corridor (#759) */}
          <WeightRate S={S} />
          {/* every weigh-in, week by week with its average (Discord 'Weight') */}
          <div className="row between" style={{ marginTop: 4 }}>
            <Button
              size="sm"
              variant="ghost"
              icon="target"
              className="bw-goal"
              style={S.targetW ? { color: 'var(--gold-ink)' } : undefined}
              onClick={goalSheet}
            >
              {S.targetW ? fmtNum(S.targetW) : t('Goal')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              trailingIcon="chevronRight"
              data-tour="home-weighins"
              onClick={weighInsSheet}
            >
              {t('All weigh-ins')}
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="muted small">{t('No weigh-ins yet. Log your weight to start the curve.')}</div>
          <Button
            size="sm"
            variant="ghost"
            icon="target"
            className="bw-goal"
            style={{ marginTop: 6, ...(S.targetW ? { color: 'var(--gold-ink)' } : {}) }}
            onClick={goalSheet}
          >
            {S.targetW ? fmtNum(S.targetW) : t('Goal')}
          </Button>
        </>
      )}
    </div>
  )
}

function GoalLine({ S, w }: { S: State; w: number }) {
  const goal = S.targetW ?? 0
  return (
    <div className="small row" style={{ color: 'var(--gold-ink)', marginTop: 4, gap: 5 }}>
      <Icon name="target" style={{ fontSize: 'var(--fs-footnote)' }} />
      <span>
        {t('Goal')} {fmtNum(S.targetW)} {S.unit} ·{' '}
        {Math.abs(goal - w) < 0.05
          ? t('reached!')
          : t(goal > w ? '{0} to gain' : '{0} to lose', fmtNum(Math.abs(goal - w)) + ' ' + S.unit)}
      </span>
    </div>
  )
}

function WeekCard({ S }: { S: State }) {
  const nav = useNavigate()
  const workouts = useWorkouts()
  // The week card's fraction: this calendar week's workouts over the weekdays with a plan, or,
  // in a coach week, the queue's sessions and your own days together (core/queue.ts weekTally).
  const { done: doneThisWeek, planned: plannedPerWeek } = weekTally(S, todayISO())
  return (
    <div className="card tap-host week-card">
      <CardHead
        icon="calendar"
        tint="var(--orange)"
        title={t('This week')}
        open={{ onClick: () => calendarSheet(), haspopup: 'dialog' }}
        sub={
          <>
            {doneThisWeek}
            {plannedPerWeek ? ' / ' + plannedPerWeek : ''} {t('this week')} ·{' '}
            {tn('{0} workout total', '{0} workouts total', workouts.length)}
          </>
        }
        action={<Icon name="chevronRight" className="chev" />}
      />
      {/* Settings → Look & Home → Weekly sets on Home (lib/muscle-targets.ts): the muscle with
          the most room this week, one tap from the Stats card. */}
      {/* Straight to Stats → Lifts, where the card is, not to the top of Overview (P5 deep link). */}
      {S.homeMuscleSets === true && <WeeklySetsHomeLine S={S} onOpen={() => nav('/stats?section=lifts')} />}
    </div>
  )
}
