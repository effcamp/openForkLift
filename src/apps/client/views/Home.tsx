import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.ts'
import { useMeasurements, useRoutines, useWeighIns, useWorkouts } from '../store/gym-records.ts'
import { effectiveRoutines, effectiveRoutineIds, nextTrainingDay, lastBW } from '@forklift/core/history'
import { fmtNum, fmtDate, todayISO, isoOf, weekStartOf, weekDayOffset, DAYS, DAYN } from '@forklift/core/format'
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
import { startOrPreview, startPickerSheet } from '../components/StartSheets.tsx'
import { daySessionsStatus } from '../lib/day-sessions.ts'
import { deriveSessionName } from '../lib/session-merge.ts'
import LineChart from '../components/LineChart.tsx'
import Icon from '../components/Icon.tsx'
import CardHead from '../components/CardHead.tsx'
import QueueRow from '../components/QueueRow.tsx'
import MiniBodyMap from '../components/MiniBodyMap.tsx'
import { queueOf, queueView, weekTally, pinState } from '@forklift/core/queue'
import { workoutsLeft } from '@forklift/core/week-left'
import { WeeklySetsHomeLine } from '../components/WeeklySets.tsx'
import { scheduleModeOf } from '@forklift/core/rotation'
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
import DailyFormCard from '../components/DailyFormCard.tsx'
import UpdateCard from '../components/UpdateCard.tsx'
import FoodHome, { foodOnHome } from '../components/FoodHome.tsx'
import type { Workout } from '@forklift/core/model'

/** One weigh-in (S.bodyweight). */
interface WeighIn {
  d: string
  w: number
  t?: number
  ins?: unknown
}

// Home = what to do now + a quick glance. Deep charts & history live in Stats.
export default function Home() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  // The banner switched off and the sync stuck: a dot on the gear (Settings → Show connection status).
  const trouble = useConnectionTrouble()
  const [weekOffset, setWeekOffset] = useState(0)

  const today = new Date()
  // A weekday can hold several routines. `todayRoutines` is the whole day; `routine` is the
  // first, kept for the one-routine glyph. The derived session name joins them (§9).
  const todayRoutines = effectiveRoutines(S, todayISO())
  const routine = todayRoutines[0] || null
  const todayName = todayRoutines.map(r => r.name).join(' + ')
  // A fulfilled pin (a coach session pinned to today and since done) reads as no override.
  const todayOvr =
    S.dayPlan?.[todayISO()] !== undefined && pinState(S, S.dayPlan[todayISO()], todayISO(), todayISO()) !== 'done'
  // An open editor on a saved workout (lib/session-edit.ts) holds S.active too, but it is not a
  // session in progress: the row takes you back to it as an edit, the way the tab bar does.
  const editingSaved = !!S.active?.editingWorkoutId
  const bw = lastBW(S)
  const weighIns = useWeighIns()
  const measurements = useMeasurements()
  const workouts = useWorkouts()
  const routines = useRoutines()
  const prevBW = weighIns.length > 1 ? weighIns[weighIns.length - 2] : null
  const delta = bw && prevBW ? (bw.w ?? 0) - (prevBW.w ?? 0) : null

  const ws = weekStartOf(S)
  // The first day of the shown week. Named for the role, not for Monday — which day that is
  // is the setting.
  const wkStart = new Date(today)
  wkStart.setDate(today.getDate() - weekDayOffset(today.getDay(), ws) + weekOffset * 7)
  const doneDays = new Set(workouts.map((w: Workout) => w.d))
  // The last session logged for today, if any — what the row below reports instead of asking
  // you to start the one you already did. Last wins, so a second session names itself. Only once
  // today's plan is covered, though: a freestyle session on a planned day, or the rotation's
  // first session done when its next one is today's too, leaves the row offering what is still
  // to do, as Start and the progress row already do. A queue session is never "covered" by an
  // earlier workout: the queue only names one it does not count as done yet.
  const loggedToday = workouts.filter((w: Workout) => w.d === todayISO())
  const queueIds = queueOf(S)?.ids ?? []
  const coveredToday = (id: string) =>
    !queueIds.includes(id) &&
    loggedToday.some((w: Workout) => (Array.isArray(w.routineIds) ? w.routineIds : [w.routineId]).includes(id))
  const doneToday = (todayRoutines.every(r => coveredToday(r.id)) && loggedToday.at(-1)) || null
  const strip = []
  for (let i = 0; i < 7; i++) {
    const d = new Date(wkStart)
    d.setDate(wkStart.getDate() + i)
    const iso = isoOf(d)
    const eff = effectiveRoutineIds(S, iso).length > 0,
      ovr = S.dayPlan?.[iso] !== undefined,
      done = doneDays.has(iso)
    // A day off with a note (#261) reads as excused, not as a plan that went by.
    const dot = done ? ' done' : dayNoteOf(S, iso) ? ' noted' : ovr && eff ? ' ovr' : eff ? ' plan' : ''
    strip.push(
      <div key={i} className={'wday' + (iso === todayISO() ? ' today' : '')} {...tappable(() => dayOverrideSheet(iso))}>
        <div className="lbl">{t(DAYS[d.getDay()])}</div>
        <div className="num">{d.getDate()}</div>
        <div className={'dot' + dot} />
      </div>
    )
  }
  const wkEnd = new Date(wkStart)
  wkEnd.setDate(wkStart.getDate() + 6)
  const wkLabel =
    weekOffset === 0
      ? t('This week')
      : `${wkStart.getDate()} ${wkStart.toLocaleDateString(dateLocale(), { month: 'short' })} – ${wkEnd.getDate()} ${wkEnd.toLocaleDateString(dateLocale(), { month: 'short' })}`

  // A coach week (S.queue) read through the same tolerant reader QueueRow uses, so a malformed
  // queue from another client shows the weekday dots, never an empty card.
  const queue = queueView(S, todayISO())
  // This card shows one thing or the other — QueueRow for a live queue, or Rotation chosen with
  // nothing built yet (S.scheduleMode), in which case there is no queue for QueueRow to render and
  // an empty-state card takes its place. Plan does the same in rotation mode: no weekday grid, only
  // the days that add a routine the loop does not have (Plan.jsx, "Also on fixed days").
  const rotating = scheduleModeOf(S) === 'rotation'
  // A planner-written queue (no rotationId) still names its weekday when it hasn't started yet —
  // that copy predates rotation and stays as it is. Our own rotation has no weekday of its own
  // (core/rotation.ts): naming one here — including on the pass's own one-day empty gap (THE
  // ONE-DAY BOUNDARY, rotation.ts) or before a first routine is even added — would be the
  // fixed-week model leaking into a schedule that was never weekday-based.
  const liveQ = queueOf(S)
  const plannerQueue = !!queue && !liveQ?.rotationId
  // Ownership, not mere presence of a rotationId: a stale id left over from a rebuilt rotation
  // would otherwise still read as "this app manages it" (core/rotation.ts).
  const managedQueue = !!liveQ && !!S.rotation && liveQ.rotationId === S.rotation.id
  // On a rest day, saying when you train next beats leaving the row as a full stop.
  const next =
    !S.active && !todayRoutines.length && !(rotating && !plannerQueue) ? nextTrainingDay(S, todayISO()) : null
  // The week card's fraction: this calendar week's workouts over the weekdays with a plan, or,
  // in a coach week, the queue's sessions and your own days together (core/queue.ts weekTally).
  const tally = weekTally(S, todayISO())
  const { done: doneThisWeek, planned: plannedPerWeek } = tally
  const left = workoutsLeft(S, todayISO())
  const on = (id: string) => isOn(S, id)
  const bwPoints = (weighIns as WeighIn[]).slice(-30).map(b => ({ t: weighInAt(b), y: b.w, d: b.d, ins: b.ins }))
  const fatPoints = bodyFatBeside(bwPoints, measurements, S.bodyComp)

  // today's session shown right under the week strip
  // Once today is done, a tap opens what you did (Discord), and a second session is one more
  // tap from there (Start another session) instead of starting the routine over by accident.
  const againOpts = () =>
    todayRoutines.length ? { again: () => startOrPreview(effectiveRoutineIds(useStore.getState().S, todayISO())) } : {}
  const onToday = () => {
    if (S.active) nav('/workout')
    else if (doneToday) workoutDetailSheet(doneToday, againOpts())
    else if (todayRoutines.length) startOrPreview(effectiveRoutineIds(S, todayISO()))
    else dayOverrideSheet(todayISO())
  }
  // Today as a rest day, until you change your mind (core/rest-day.ts). In a rotation the session
  // stays next; on fixed weekdays today's is passed over.
  const canRest = canRestOn(S, todayISO())
  const behindRest = plannedWithoutRest(S, todayISO())
  const restToday = () => {
    const iso = todayISO()
    const was = S.dayPlan?.[iso]
    useStore.getState().update(s => setDayPlan(s, iso, 'rest'))
    useUI.getState().toast(rotating ? t('Rest day. {0} stays up next.', todayName) : t('Rest day. Enjoy it.'), {
      action: t('Undo'),
      onAction: () => useStore.getState().update(s => setDayPlan(s, iso, was))
    })
  }
  const trainAfterAll = () => useStore.getState().update(s => setDayPlan(s, todayISO(), undefined))
  // A chip on the coach week's progress row starts that one routine, in any order. A session
  // already in progress wins, as on the today row — starting another would overwrite it.
  const progChip = programmeChip(S)
  const onQueueStart = (id: string) => {
    if (S.active) nav('/workout')
    else startOrPreview([id])
  }
  // A weekday trained separately (#908): each of its sessions gets a row of its own below, with
  // its own Start and its own Done. Only while nothing runs; a running one is the row above.
  const apartSessions = S.active ? [] : daySessionsStatus(S, todayISO()).filter(x => x.routines.length)
  const splitDay = apartSessions.length > 1
  // Two or more sessions done today (#1538): each gets its row, in the order you did them, and
  // opens its own workout. The row used to name only the last one, so the first looked lost.
  const doneRows =
    !S.active && !splitDay && doneToday && loggedToday.length > 1
      ? [...loggedToday].sort((a, b) => (a.start || 0) - (b.start || 0))
      : null

  // The week and today's session, with the welcome card under it while there is no routine yet.
  // First on the page until the person moves it (Customize).
  const todayCard = (
    <>
      <div className="card">
        {/* A running programme (core/programmes.ts) wrote this week's plan: where it stands, one tap from its screen. */}
        {progChip && (
          <button type="button" className="chip ichip prog-chip" onClick={() => nav('/plan/programmes')}>
            <Icon name="calendar" />
            <span>{progChip}</span>
          </button>
        )}
        {/* A coach week runs by order, not by weekday, so its progress row stands in for the
          seven dots (components/QueueRow.tsx). The today row below stays as it is: the queue's
          next session reaches it through effectiveRoutineIds like any planned routine. */}
        {rotating ? (
          queue ? (
            <QueueRow S={S} today={todayISO()} onStart={onQueueStart} managed={managedQueue} />
          ) : (
            <div className="empty">
              {t('No rotation yet. Add routines to it in Plan.')}
              <div style={{ marginTop: 10 }}>
                <Button size="sm" variant="tinted" onClick={() => nav('/plan')}>
                  {t('Set up in Plan')}
                </Button>
              </div>
            </div>
          )
        ) : (
          <>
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
          </>
        )}
        {/* The week's plan as a countdown (#753, core/week-left.ts): "2 of 4 left this week". */}
        {left && (
          <div className={'small dim wkleft' + (left.left > 0 ? '' : ' done')}>
            {left.left > 0
              ? tn('{0} of {1} left this week', '{0} of {1} left this week', left.left, left.of)
              : t('All done this week. Nice.')}
          </div>
        )}
        {/* Once today's session is logged the row stops asking for it. The week strip already
          knew (its dot goes 'done'); this row did not, so a finished day kept showing the
          routine name behind a green Start tag and read as still outstanding (issue #4).
          An in-progress session still wins — that one is happening right now. Tapping a done
          row opens that workout, with Start another session there for a second one. */}
        {splitDay ? (
          apartSessions.map((x, i) => {
            const name = deriveSessionName(x.routines.map(r => r.name))
            return (
              <div
                key={x.ids.join('+')}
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
                    <div className="lbl2">
                      {t('Today')} · {t('{0} of {1}', String(i + 1), String(apartSessions.length))}
                    </div>
                    <div className="ttl">{x.done ? t('{0} (done)', name) : name}</div>
                  </div>
                </div>
                {x.done ? (
                  <span
                    className="tag"
                    style={{ color: 'var(--green)', background: 'color-mix(in srgb,var(--green) 16%,transparent)' }}
                  >
                    {t('Done')}
                  </span>
                ) : (
                  <span className="row" style={{ gap: 8 }}>
                    <MiniBodyMap routines={x.routines} body={S.body} />
                    <span className="tag acc">{t('Start')}</span>
                  </span>
                )}
              </div>
            )
          })
        ) : doneRows ? (
          doneRows.map((w, i) => (
            <div
              key={w.id}
              className="today-row today-split"
              data-tour={i ? undefined : 'today'}
              {...tappable(() => workoutDetailSheet(w, againOpts()))}
            >
              <div className="row" style={{ gap: 9, minWidth: 0 }}>
                <span className="lrow-i" style={{ background: 'var(--surface-3)' }}>
                  <Icon name="checkCircle" style={{ color: 'var(--green)' }} />
                </span>
                <div style={{ minWidth: 0 }}>
                  <div className="lbl2">
                    {t('Today')} · {t('{0} of {1}', String(i + 1), String(doneRows.length))}
                  </div>
                  <div className="ttl">{w.name ? t('{0} (done)', w.name) : t('Workout done')}</div>
                </div>
              </div>
              <span
                className="tag"
                style={{ color: 'var(--green)', background: 'color-mix(in srgb,var(--green) 16%,transparent)' }}
              >
                {t('Done')}
              </span>
            </div>
          ))
        ) : (
          <div className="today-row" data-tour="today" {...tappable(onToday)}>
            <div className="row" style={{ gap: 9, minWidth: 0 }}>
              <span
                className="lrow-i"
                style={{
                  background: S.active
                    ? 'var(--orange)'
                    : doneToday
                      ? 'var(--surface-3)'
                      : routine
                        ? 'var(--acc)'
                        : 'var(--surface-3)',
                  // the rest day's moon on the grey square: white on #e3e3e8 vanished in the light theme
                  ...(!S.active && !doneToday && !routine ? { color: 'var(--label-2)' } : {})
                }}
              >
                <Icon
                  name={
                    S.active
                      ? editingSaved
                        ? 'pencil'
                        : 'play'
                      : doneToday
                        ? 'checkCircle'
                        : routine
                          ? glyphOf(routine.emoji)
                          : 'moon'
                  }
                  style={doneToday && !S.active ? { color: 'var(--green)' } : undefined}
                />
              </span>
              <div style={{ minWidth: 0 }}>
                <div className="lbl2">{t('Today')}</div>
                <div className="ttl">
                  {S.active
                    ? editingSaved
                      ? S.active.name
                      : t('{0} (in progress)', S.active.name)
                    : doneToday
                      ? doneToday.name
                        ? t('{0} (done)', doneToday.name)
                        : t('Workout done')
                      : routine
                        ? todayName
                        : t('Rest day')}
                  {todayOvr && routine && !doneToday ? ' · ' + t('rescheduled') : ''}
                </div>
                {next && !doneToday && (
                  <div className="ss">{t('Next session: {0}, {1}', t(DAYN[next.weekday]), next.routine.name)}</div>
                )}
              </div>
            </div>
            {S.active ? (
              <span
                className="tag"
                style={{ color: 'var(--orange-ink)', background: 'color-mix(in srgb,var(--orange) 16%,transparent)' }}
              >
                {editingSaved ? t('Edit') : t('Resume')}
              </span>
            ) : doneToday ? (
              <span
                className="tag"
                style={{ color: 'var(--green)', background: 'color-mix(in srgb,var(--green) 16%,transparent)' }}
              >
                {t('Done')}
              </span>
            ) : routine ? (
              <span className="row" style={{ gap: 8 }}>
                <MiniBodyMap routines={todayRoutines} body={S.body} />
                <span className="tag acc">{t('Start')}</span>
              </span>
            ) : (
              <Icon name="plus" className="chev" />
            )}
          </div>
        )}
        {/* The row above starts today's plan in one tap, and so does the Start button in the tab
          bar — which is the whole problem when you want something else. Both jump straight into
          the planned session whenever there is one, so the Start screen (a freestyle session,
          and your other routines) is only reachable on a day with nothing planned. The one other
          way in, "Choose a different workout" on the weigh-in sheet, does not exist when the
          weigh-in is switched off. This is that door, and it starts nothing on its own. */}
        {!S.active && (
          <div className="today-acts">
            <Button size="sm" variant="ghost" className="dim" icon="swap" onClick={startPickerSheet}>
              {t('Choose a different workout')}
            </Button>
            {/* A day off, and back again: the plan waits behind it (core/rest-day.ts). */}
            {canRest ? (
              <Button size="sm" variant="ghost" className="dim" icon="moon" onClick={restToday}>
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
        )}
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
          { id: 'today', node: todayCard },
          // What has rested and what is still recovering, kindly (lib/recovery-hint.ts).
          { id: 'recovery', node: on('health') && <RecoveryHint S={S} /> },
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
          // Today's check-in and vitals, compact; the insights stay in Stats (#241).
          {
            id: 'dailyform',
            node: on('health') && <DailyFormCard S={S} compact onOpen={() => void nav('/stats')} />
          },
          {
            id: 'bodyweight',
            node: on('body') && (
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
                        <span
                          className="small row"
                          style={{ gap: 2, fontWeight: 500, color: bwDeltaColor(delta, bw.w) }}
                        >
                          <Icon name={delta > 0 ? 'arrowUp' : 'arrowDown'} style={{ fontSize: 'var(--fs-caption)' }} />
                          {fmtNum(Math.abs(delta))}
                        </span>
                      )}
                      <span className="dim small" style={{ marginInlineStart: 'auto' }}>
                        {fmtDate(bw.d, true)}
                      </span>
                    </div>
                    {S.targetW && (
                      <div className="small row" style={{ color: 'var(--gold-ink)', marginTop: 4, gap: 5 }}>
                        <Icon name="target" style={{ fontSize: 'var(--fs-footnote)' }} />
                        <span>
                          {t('Goal')} {fmtNum(S.targetW)} {S.unit} ·{' '}
                          {Math.abs(S.targetW - (bw.w ?? 0)) < 0.05
                            ? t('reached!')
                            : t(
                                S.targetW > (bw.w ?? 0) ? '{0} to gain' : '{0} to lose',
                                fmtNum(Math.abs(S.targetW - (bw.w ?? 0))) + ' ' + S.unit
                              )}
                        </span>
                      </div>
                    )}
                    <div className="chart" style={{ marginTop: 8 }}>
                      <LineChart
                        points={bwPoints}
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
          },
          // Today's food from the diary, against the day's targets (components/FoodHome.tsx).
          { id: 'food', node: foodOnHome() && <FoodHome /> },
          // This week against the plan, and the month calendar of planned and trained days behind it.
          {
            id: 'week',
            node: (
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
        ]}
      />
      <CustomizeLink page="home" />
    </div>
  )
}
