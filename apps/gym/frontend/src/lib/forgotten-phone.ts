// The phone's side of Forgotten workouts (lib/forgotten-workout.ts decides, this follows): a check
// every 30 s while a workout runs and whenever the app comes to the front, the in-app card
// (components/ForgottenPrompt.tsx), a local notification planned for the moment the question is
// due (Keep going / Finish right on it), the gym leave the native gym reminder noticed, and the
// finish itself. Phone apps only: a laptop's tab never ends a phone's workout.
//
// The page sleeps with the app in the background, so the notification is planned ahead (at
// askAt) and the finish happens when the app wakes: the end saved is the last set plus its rest
// either way, so a late finish loses nothing. A notification that went out counts as asked.
import { MOBILE } from './mobile.ts'
import { t } from './i18n-core.ts'
import { fmtClock } from './format.ts'
import { withoutAlarmPrompt } from './exact-alarm.ts'
import {
  decideForgotten,
  honestEnd,
  readForgottenPrefs,
  readForgottenState,
  writeForgottenState,
  keepGoingPatch,
  leaveGymOn
} from './forgotten-workout.ts'
import type { ForgottenDecision, ForgottenPrefs } from './forgotten-workout.ts'
import type { ExactAlarmPlugin } from './exact-alarm.ts'
import type { State, Workout } from '../types/model.ts'

export const ASK_NOTIFICATION_ID = 3100
export const LEFT_NOTIFICATION_ID = 3001 // posted by the native gym reminder (GymReminder.java, GymReminderPlugin.swift)
export const ASK_ACTIONS = 'og-forgotten'
export const LEFT_ACTIONS = 'og-left'
const CHECK_MS = 30 * 1000

type Active = Workout & { reopenedAt?: unknown }
interface StoreState {
  S?: (Omit<State, 'active'> & { active?: Active | null }) | null
  tourSandbox?: unknown
}
/** The parts of a zustand store read here. */
interface StoreLike<T> {
  getState: () => T
  subscribe: (fn: (s: T, prev: T) => void) => () => void
}
/** A rest or hold on the clock (useUI's timer and work). */
interface Run {
  endsAt?: unknown
  ready?: unknown
  paused?: unknown
}
interface UIState {
  timer?: Run | null
  work?: Run | null
}
type ForgottenCopy = ReturnType<typeof forgottenCopy>
export interface PromptProps {
  state: ForgottenDecision['state']
  deadline: number | undefined
  copy: ForgottenCopy
  clock: typeof fmtClock
}
export interface PromptHandle {
  close?: () => void
}
interface Notification {
  id?: number
  title?: string
  body?: string
  schedule?: { at: Date; allowWhileIdle?: boolean }
  actionTypeId?: string
  extra?: { forgotten?: string | null } | null
  isExactNotification?: boolean
}
interface ActionEvent {
  actionId?: string
  notification?: Notification | null
}
/** The part of @capacitor/local-notifications this uses (`deps.notifications`: the tests' stand-in). */
interface Notifications extends ExactAlarmPlugin {
  cancel: (o: { notifications: { id: number }[] }) => Promise<unknown>
  checkPermissions: () => Promise<{ display: string }>
  schedule: (o: { notifications: Notification[] }) => Promise<unknown>
  registerActionTypes?: (o: {
    types: { id: string; actions: { id: string; title: string; foreground?: boolean }[] }[]
  }) => Promise<unknown>
  addListener: (
    event: 'localNotificationActionPerformed',
    fn: (e: ActionEvent) => void
  ) => Promise<{ remove?: () => unknown }> | { remove?: () => unknown }
}
interface SessionDeadline {
  wid?: string
  endBy?: number
  at?: number
  title?: string
}
interface LeftRead {
  at?: unknown
  answer?: string
}
export interface ForgottenOptions {
  useStore: StoreLike<StoreState>
  useUI: StoreLike<UIState>
  finish: (opts?: { end?: number | undefined; auto?: 'idle' | 'left' | undefined }) => unknown
  discard?: () => unknown
  openPrompt: (props: PromptProps) => PromptHandle | null | undefined
  gymOn?: () => boolean
  noteUse?: (wid: string, at: number) => unknown
  sessionDeadline?: (d: SessionDeadline) => unknown
  readLeft?: () => Promise<LeftRead | null | undefined> | LeftRead | null | undefined
  onLeft?: (cb: (at: number, answer?: string) => void) => (() => void) | null | undefined
  notifications?: Notifications
}
type Deps = ForgottenOptions & { gymOn: () => boolean }

let deps: Deps | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let shown: { wid: string; state: ForgottenDecision['state']; handle: PromptHandle | null | undefined } | null = null // the card on screen
let planned: string | null = null // the notification planned last ("wid|at", '' for none, null: not known, as at launch)
let planning: Promise<void> = Promise.resolve()

// Handed out inside an object: a Capacitor plugin proxy answers `then` with a native call that
// never settles, so a promise resolved with the bare proxy hangs (#42, the Coach's hang).
// `deps.notifications`: the tests' stand-in.
const ln = async (): Promise<{ L: Notifications } | null> => {
  if (!MOBILE) return null
  if (deps?.notifications) return { L: deps.notifications }
  try {
    // The plugin's own types are wider than the part used here.
    return { L: (await import('@capacitor/local-notifications')).LocalNotifications as unknown as Notifications }
  } catch {
    return null
  }
}

/** The texts, in the app's language (also handed to the native gym reminder for its notification). */
export function forgottenCopy(prefs: ForgottenPrefs = readForgottenPrefs()) {
  return {
    askTitle: t('Still training?'),
    askBody: t(
      'No set for {0} minutes. If you’re done, I’ll wrap it up in {1} minutes, ending at your last set.',
      prefs.askMin,
      prefs.graceMin
    ),
    leftTitle: t('Looks like you left the gym'),
    leftBody: t('Finish the workout now? Otherwise it ends by itself in {0} minutes.', prefs.graceMin),
    keep: t('Keep going'),
    finish: t('Finish'),
    finishNow: t('Finish now'),
    discard: t('Discard')
  }
}

let actionsRegistered = false
async function registerActions(L: Notifications): Promise<void> {
  if (actionsRegistered || !L?.registerActionTypes) return
  const c = forgottenCopy()
  try {
    await L.registerActionTypes({
      types: [
        // Both open the app: a Keep going the page never heard (iOS runs no page for a background
        // action) would let the workout end by itself after all.
        {
          id: ASK_ACTIONS,
          actions: [
            { id: 'keep', title: c.keep, foreground: true },
            { id: 'finish', title: c.finish, foreground: true }
          ]
        },
        {
          id: LEFT_ACTIONS,
          actions: [
            { id: 'finish', title: c.finishNow, foreground: true },
            { id: 'keep', title: c.keep, foreground: true }
          ]
        }
      ]
    })
    actionsRegistered = true
  } catch {
    /* an older shell: the notification still opens the app */
  }
}

/**
 * The phone's own workout session (HealthKit, AirPods heart rate) ends by itself when the question
 * planned for `at` goes unanswered for the grace, saved as the page's finish would save it. Only
 * while that notification is really planned: a workout nobody was asked about is never ended.
 */
function endSessionBy(wid?: string | null, at?: number): void {
  if (!deps?.sessionDeadline) return
  const S = deps.useStore.getState().S
  if (!wid || !at || !S?.active || S.active.id !== wid) {
    deps.sessionDeadline({})
    return
  }
  const endBy = at + readForgottenPrefs().graceMin * 60e3
  // A minute after the page's own finish (checked every 30 s): an awake page ends it first and still reads its heart rate.
  deps.sessionDeadline({
    wid,
    endBy: endBy + 2 * CHECK_MS,
    at: honestEnd(S.active, { restSec: Number(S.restSec) || 0, now: endBy }),
    title: S.active.name
  })
}

/**
 * The notification for "Still training?", planned for `at`; or none (`at` 0). Never asks for permission.
 * One at a time, in order: a set and the watch's Finish right after it must not let the set's
 * schedule land after the finish's cancel (the question then came 45 minutes after the finish).
 */
function planNotification(wid: string | null, at: number): Promise<void> {
  planning = planning.then(
    () => planNow(wid, at),
    () => planNow(wid, at)
  )
  return planning
}
async function planNow(wid: string | null, at: number): Promise<void> {
  const key = wid && at ? wid + '|' + at : ''
  if (key === planned) return
  const L = (await ln())?.L
  if (!L) return
  planned = key
  try {
    await L.cancel({ notifications: [{ id: ASK_NOTIFICATION_ID }] }) // a failed cancel leaves planned unknown, so the next look tries again
    if (!key) {
      writeForgottenState(wid, { notifyAt: 0 })
      endSessionBy()
      return
    }
    if ((await L.checkPermissions()).display !== 'granted') {
      writeForgottenState(wid, { notifyAt: 0 })
      endSessionBy()
      return
    }
    await registerActions(L)
    const c = forgottenCopy()
    const list = await withoutAlarmPrompt<Notification>(L, [
      {
        id: ASK_NOTIFICATION_ID,
        title: c.askTitle,
        body: c.askBody,
        schedule: { at: new Date(at), allowWhileIdle: true },
        actionTypeId: ASK_ACTIONS,
        extra: { forgotten: wid }
      }
    ])
    // Planned for a workout that has ended since (the watch's start, sets and finish read in one go
    // as the page woke): its finish found nothing planned to take back, so this one must not go out.
    if (deps?.useStore.getState().S?.active?.id !== wid) {
      planned = ''
      endSessionBy()
      return
    }
    await L.schedule({ notifications: list })
    // Went out at `at` unless the workout moves on before: then this is planned again, later.
    writeForgottenState(wid, { notifyAt: at })
    endSessionBy(wid, at)
  } catch {
    // Not known what is planned now (the next look tries again): no deadline, so a workout
    // nobody was asked about is never ended.
    planned = null
    endSessionBy()
  }
}

/** The rest and hold counting down now (a paused or finished one is not). */
const counting = (ui: UIState): Run[] =>
  [ui.timer && !ui.timer.ready && !ui.timer.paused && ui.timer, ui.work && !ui.work.paused && ui.work].filter(
    (r): r is Run => !!r
  )

/** When the question counts as asked: shown here, or its notification gone out. */
function askedAtOf(st: { askedAt: number; notifyAt: number }, now: number): number {
  if (st.askedAt) return st.askedAt
  return st.notifyAt && st.notifyAt <= now ? st.notifyAt : 0
}

/** One look at the running workout. Exported for the tests. */
export function checkForgotten(now = Date.now()): ForgottenDecision | null {
  if (!deps) return null
  const { useStore, useUI } = deps
  const S = useStore.getState().S
  const A = S?.active
  if (!A || useStore.getState().tourSandbox) {
    hide()
    if (planned !== '') void planNotification(null, 0)
    return null
  }
  const prefs = readForgottenPrefs()
  const st = readForgottenState(A.id)
  // A rest or hold counting is the workout going on: idle counts from its end, so the question (and
  // the phone session's deadline) waits past a long hold. One past its end (overtime): not asked.
  const runs = counting(useUI.getState())
  const busyUntil = Math.max(0, ...runs.map(r => Number(r.endsAt) || 0))
  const d = decideForgotten({
    A,
    now,
    prefs,
    leaveGym: leaveGymOn(prefs, deps.gymOn()),
    leftAt: st.leftAt,
    askedAt: askedAtOf(st, now),
    snoozeAt: st.snoozeAt,
    activeAt: Math.max(Number(A.reopenedAt) || 0, busyUntil),
    resting: runs.length > 0 && busyUntil <= now,
    restSec: Number(S.restSec) || 0
  })
  if (d.state === 'end') {
    hide()
    void planNotification(null, 0)
    writeForgottenState(null, {})
    deps.finish({ end: d.endAt, auto: d.reason })
    return d
  }
  if (d.state === 'ask' || d.state === 'left') {
    if (d.askNow) writeForgottenState(A.id, { askedAt: now })
    show(A.id, d)
    return d
  }
  hide()
  void planNotification(A.id, d.state === 'active' && d.askAt ? d.askAt : 0)
  return d
}

function show(wid: string, d: ForgottenDecision): void {
  if (!deps) return
  if (shown && shown.wid === wid && shown.state === d.state) return
  hide()
  shown = {
    wid,
    state: d.state,
    handle: deps.openPrompt({ state: d.state, deadline: d.deadline, copy: forgottenCopy(), clock: fmtClock })
  }
}
function hide(): void {
  if (!shown) return
  try {
    shown.handle?.close?.()
  } catch {
    /* gone already */
  }
  shown = null
}

/** "Keep going", from the card, the notification or a watch (`at`: when it was tapped). */
export function keepGoing(at = Date.now()): void {
  const A = deps?.useStore.getState().S?.active
  if (!A) return
  writeForgottenState(A.id, keepGoingPatch(at))
  hide()
  deps?.noteUse?.(A.id, at)
  checkForgotten()
}

/** "Finish" / "Finish now": the ordinary finish, with the summary, ending now. */
export function finishFromPrompt(): void {
  const A = deps?.useStore.getState().S?.active
  hide()
  if (!A) return
  writeForgottenState(null, {})
  deps?.finish()
}

/** "Discard" (left the gym only): asked once more by the screen that offers it. */
export function discardFromPrompt(): void {
  hide()
  writeForgottenState(null, {})
  deps?.discard?.()
}

/**
 * The native gym reminder saw the phone leave a gym at `at`; `answer`: what was tapped on its
 * notification ('finish', 'keep'), if the app was opened from one of its buttons.
 */
export function noteLeftGym(at: number, answer = ''): void {
  const A = deps?.useStore.getState().S?.active
  if (!A || !(at > 0)) return
  const st = readForgottenState(A.id)
  // A leave from before this workout (or before its last Keep going) is old news.
  if (at <= Math.max(Number(A.start) || 0, st.snoozeAt)) return
  if (at > st.leftAt) writeForgottenState(A.id, { leftAt: at })
  if (answer === 'finish') {
    finishFromPrompt()
    return
  }
  if (answer === 'keep') {
    keepGoing()
    return
  }
  checkForgotten()
}

/**
 * Starts looking after forgotten workouts. `opts`: finish(opts?), discard(), openPrompt(props)
 * returning { close }, gymOn() (the gym reminder set up here), noteUse(wid) for the watches,
 * readLeft() → the native side's last gym leave { at } or null, onLeft(cb) → stop.
 */
export function startForgotten({ useStore, useUI, ...rest }: ForgottenOptions): () => void {
  if (!MOBILE) return () => {}
  const d: Deps = { useStore, useUI, gymOn: () => false, ...rest }
  deps = d
  let lastId = useStore.getState().S?.active?.id || null
  const tick = () => {
    clearTimeout(timer)
    const run = !!useStore.getState().S?.active
    if (run)
      timer = setTimeout(() => {
        checkForgotten()
        tick()
      }, CHECK_MS)
  }
  const readLeft = async () => {
    try {
      const r = await d.readLeft?.()
      if (r?.at) noteLeftGym(Number(r.at), r.answer)
    } catch {
      /* no gym reminder here */
    }
  }
  const offStore = useStore.subscribe((s, prev) => {
    if (s.S === prev.S) return
    const id = s.S?.active?.id || null
    // Another workout (or none): this one's question and leave are not its business.
    if (id !== lastId) {
      lastId = id
      hide()
      if (!id) writeForgottenState(null, {})
    }
    // Something changed in the workout (a set): the planned question moves, a shown card goes.
    if (id && s.S?.active !== prev.S?.active) checkForgotten()
    else if (!id) checkForgotten()
    tick()
  })
  // A rest or hold started, ended or moved (not its every tick): the question moves with it.
  const runKey = (u: UIState): string => JSON.stringify(counting(u).map(r => r.endsAt || 0))
  const offUI = useUI.subscribe((u, prev) => {
    if (runKey(u) !== runKey(prev)) checkForgotten()
  })
  const onVisible = () => {
    if (document.visibilityState === 'visible') {
      void readLeft()
      checkForgotten()
      tick()
    }
  }
  document.addEventListener('visibilitychange', onVisible)
  let offLeft = () => {}
  try {
    offLeft = d.onLeft?.((at, answer) => noteLeftGym(at, answer)) || (() => {})
  } catch {
    /* none */
  }
  // The notification's buttons (and a tap on it, which just opens the app on the card).
  let handle: { remove?: () => unknown } | null = null
  let gone = false
  ln()
    .then(
      x =>
        x?.L &&
        Promise.resolve(
          x.L.addListener('localNotificationActionPerformed', e => {
            const n = e?.notification
            const ours = n?.id === ASK_NOTIFICATION_ID || n?.id === LEFT_NOTIFICATION_ID || n?.extra?.forgotten
            if (!ours) return
            if (e.actionId === 'keep') keepGoing()
            else if (e.actionId === 'finish') finishFromPrompt()
            else checkForgotten()
          })
        ).then(h => {
          if (gone) h?.remove?.()
          else handle = h
        })
    )
    .catch(() => {})
  void readLeft()
  checkForgotten()
  tick()
  return () => {
    gone = true
    clearTimeout(timer)
    offStore()
    offLeft()
    offUI()
    document.removeEventListener('visibilitychange', onVisible)
    try {
      handle?.remove?.()
    } catch {
      /* gone */
    }
    hide()
    deps = null
  }
}

/** For the tests. */
export function _resetForgottenPhone(): void {
  deps = null
  shown = null
  planned = null
  planning = Promise.resolve()
  actionsRegistered = false
  clearTimeout(timer)
}
