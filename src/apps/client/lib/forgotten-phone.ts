// The phone's side of Forgotten workouts (lib/forgotten-workout.ts decides, this follows): a check
// every 30 s while a workout runs and whenever the app comes to the front, the in-app card
// (components/ForgottenPrompt.tsx), a local notification planned for the moment the question is
// due (Keep going / Finish right on it), and the finish itself.
// Phone apps only: a laptop's tab never ends a phone's workout.
//
// The page sleeps with the app in the background, so the notification is planned ahead (at
// askAt) and the finish happens when the app wakes: the end saved is the last set plus its rest
// either way, so a late finish loses nothing. A notification that went out counts as asked.
//
// Sets logged meanwhile on the workout's notification or the widget wait in the phone's queues. They
// are taken in (`takeTaps`) before the question is put or the workout ended. While the app is gone the
// phone moves the planned question with each of them itself (ForgottenAsk.java).
import { MOBILE } from './mobile.ts'
import { t } from '@forklift/core/i18n'
import { fmtClock } from '@forklift/core/format'
import { withoutAlarmPrompt } from './exact-alarm.ts'
import {
  decideForgotten,
  lastSetOf,
  readForgottenPrefs,
  readForgottenState,
  writeForgottenState,
  keepGoingPatch
} from './forgotten-workout.ts'
import { defaultRest } from '@forklift/core/rest-defaults'
import type { ForgottenDecision, ForgottenPrefs } from './forgotten-workout.ts'
import type { ExactAlarmPlugin } from './exact-alarm.ts'
import type { StoreApi } from 'zustand'
import type { StoreState } from '../store/useStore.ts'
import type { RestTimer, UIState, WorkTimer } from '../store/useUI.ts'

export const ASK_NOTIFICATION_ID = 3100
export const ASK_ACTIONS = 'og-forgotten'
const CHECK_MS = 30 * 1000

/** The default rest of the exercise last logged, which the workout's end is counted from. */
const lastRest = (S: StoreState['S']) => {
  const entry = lastSetOf(S.active)?.entry
  return defaultRest(S, entry?.id, entry?.target)
}

/** A rest or hold on the clock (useUI's timer and work). */
type Run = RestTimer | WorkTimer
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
  /** `askMin`: what the phone moves the question by; `at`: when it goes out, as it was planned or moved. */
  extra?: { forgotten?: string | null; askMin?: number; at?: number } | null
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
  getByIds?: (o: { ids: number[] }) => Promise<{ notifications: Notification[] }>
  removeDeliveredNotificationsById?: (o: { ids: number[] }) => Promise<unknown>
  registerActionTypes?: (o: {
    types: { id: string; actions: { id: string; title: string; foreground?: boolean }[] }[]
  }) => Promise<unknown>
  addListener: (
    event: 'localNotificationActionPerformed',
    fn: (e: ActionEvent) => void
  ) => Promise<{ remove?: () => unknown }> | { remove?: () => unknown }
}
export interface ForgottenOptions {
  useStore: StoreApi<StoreState>
  useUI: StoreApi<UIState>
  finish: (opts?: { end?: number | undefined; auto?: 'idle' | undefined }) => unknown
  openPrompt: (props: PromptProps) => PromptHandle | null | undefined
  notifications?: Notifications
  /** Takes in the sets that wait on the phone (lib/waiting-taps.ts). False when some may still wait. */
  takeTaps?: () => Promise<boolean>
}

let deps: ForgottenOptions | null = null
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

/** The texts. */
export function forgottenCopy(prefs: ForgottenPrefs = readForgottenPrefs()) {
  return {
    askTitle: t('Still training?'),
    askBody: t(
      'No set for {0} minutes. If you’re done, I’ll wrap it up in {1} minutes, ending at your last set.',
      prefs.askMin,
      prefs.graceMin
    ),
    keep: t('Keep going'),
    finish: t('Finish')
  }
}

let actionsRegistered = false
async function registerActions(L: Notifications): Promise<void> {
  if (actionsRegistered || !L?.registerActionTypes) return
  const c = forgottenCopy()
  try {
    await L.registerActionTypes({
      types: [
        // Both open the app: a Keep going the page never heard (nothing runs the page for a
        // background action) would let the workout end by itself after all.
        {
          id: ASK_ACTIONS,
          actions: [
            { id: 'keep', title: c.keep, foreground: true },
            { id: 'finish', title: c.finish, foreground: true }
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
 * The notification for "Still training?", planned for `at`; or none (`at` 0). Never asks for permission.
 * One at a time, in order: a set and a Finish right after it must not let the set's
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
      // One that went out is about a workout that is over, or a question answered.
      await L.removeDeliveredNotificationsById?.({ ids: [ASK_NOTIFICATION_ID] })
      writeForgottenState(wid, { notifyAt: 0 })
      return
    }
    if ((await L.checkPermissions()).display !== 'granted') {
      writeForgottenState(wid, { notifyAt: 0 })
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
        extra: { forgotten: wid, askMin: readForgottenPrefs().askMin, at }
      }
    ])
    // Planned for a workout that has ended since (the widget's taps read in one go
    // as the page woke): its finish found nothing planned to take back, so this one must not go out.
    if (deps?.useStore.getState().S?.active?.id !== wid) {
      planned = ''
      return
    }
    await L.schedule({ notifications: list })
    // Went out at `at` unless the workout moves on before: then this is planned again, later.
    writeForgottenState(wid, { notifyAt: at })
  } catch {
    // Not known what is planned now: the next look tries again.
    planned = null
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

let taking: Promise<boolean> | null = null
/** Another look once the sets that wait on the phone are in. No look counts until then: each set taken in is a change, and
    a rest that starts with it, though it was over long ago, would plan the question anew. */
function lookWithTaps(): void {
  taking ??= tapsIn().finally(() => {
    taking = null
  })
  void taking.then(
    all => checkForgotten(Date.now(), all ? 'in' : 'waiting'),
    () => null
  )
}

/** Takes in the sets that wait. False when some may still wait. */
async function tapsIn(): Promise<boolean> {
  await hearMoved() // first: taking them in may plan it anew
  return (await deps?.takeTaps?.().catch(() => false)) ?? true
}

// The phone may have moved the question while the app was gone. One that went out then counts as asked too.
async function hearMoved(): Promise<void> {
  const wid = deps?.useStore.getState().S?.active?.id
  if (!wid) return
  try {
    const { notifications = [] } = (await (await ln())?.L.getByIds?.({ ids: [ASK_NOTIFICATION_ID] })) ?? {}
    const { forgotten, at } = notifications[0]?.extra ?? {}
    if (forgotten !== wid || !at || at === readForgottenState(wid).notifyAt) return
    writeForgottenState(wid, { notifyAt: at })
    planned = null
  } catch {
    /* an older shell: as it was planned here */
  }
}

/**
 * One look at the running workout. `taps`: whether the sets that wait on the phone are in. Nothing is asked before they
 * were looked for, and the workout is not ended while some may be missing. Exported for the tests.
 */
export function checkForgotten(
  now = Date.now(),
  taps: 'unknown' | 'in' | 'waiting' = deps?.takeTaps ? 'unknown' : 'in'
): ForgottenDecision | null {
  if (!deps || (taking && taps === 'unknown')) return null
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
  const busyUntil = Math.max(0, ...runs.map(r => r.endsAt || 0))
  const d = decideForgotten({
    A,
    now,
    prefs,
    askedAt: askedAtOf(st, now),
    snoozeAt: st.snoozeAt,
    activeAt: Math.max(Number(A.reopenedAt) || 0, busyUntil),
    resting: runs.length > 0 && busyUntil <= now,
    restSec: lastRest(S)
  })
  if ((d.state === 'end' || d.state === 'ask') && taps === 'unknown') {
    lookWithTaps()
    return null
  }
  if (d.state === 'end' && taps === 'waiting') return null // the next look tries again
  follow(A.id, d, now)
  return d
}

// What a look decided, done.
function follow(wid: string, d: ForgottenDecision, now: number): void {
  if (d.state === 'end') {
    hide()
    void planNotification(null, 0)
    writeForgottenState(null, {})
    deps?.finish({ end: d.endAt, auto: d.reason })
  } else if (d.state === 'ask') {
    if (d.askNow) writeForgottenState(wid, { askedAt: now })
    show(wid, d)
  } else {
    hide()
    void planNotification(wid, d.state === 'active' && d.askAt ? d.askAt : 0)
  }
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

/** "Keep going", from the card, or the notification (`at`: when it was tapped). */
export function keepGoing(at = Date.now()): void {
  const A = deps?.useStore.getState().S?.active
  if (!A) return
  writeForgottenState(A.id, keepGoingPatch(at))
  hide()
  checkForgotten()
}

/** "Finish": the ordinary finish, with the summary, ending now. */
export function finishFromPrompt(): void {
  hide()
  const finish = () => {
    if (!deps?.useStore.getState().S?.active) return
    writeForgottenState(null, {})
    deps.finish()
  }
  if (deps?.takeTaps) void tapsIn().then(finish, finish)
  else finish()
}

/**
 * Starts looking after forgotten workouts. `opts`: finish(opts?), openPrompt(props) returning
 * { close }.
 */
export function startForgotten({ useStore, useUI, ...rest }: ForgottenOptions): () => void {
  if (!MOBILE) return () => {}
  deps = { useStore, useUI, ...rest }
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
  const offStore = useStore.subscribe((s, prev) => {
    if (s.S === prev.S) return
    const id = s.S?.active?.id || null
    // Another workout (or none): this one's question is not its business.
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
      checkForgotten()
      tick()
    }
  }
  document.addEventListener('visibilitychange', onVisible)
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
            const ours = n?.id === ASK_NOTIFICATION_ID || n?.extra?.forgotten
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
  checkForgotten()
  tick()
  return () => {
    gone = true
    clearTimeout(timer)
    offStore()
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
  taking = null
  planning = Promise.resolve()
  actionsRegistered = false
  clearTimeout(timer)
}
