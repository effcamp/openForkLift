// Log a set from the Home Screen widget (v1.4.5), the page's side. While a workout runs, the
// widget snapshot (lib/widgets.js) carries `logger`: the set to do now and the few after it, each
// with what its − and + buttons step through, worked out here with the workout screen's own rules
// (the exercise's weight step or the profile's, the dumbbells or the machine stack you own, reps
// in twos on a per-side exercise, five seconds on a hold). The widget only moves along those
// lists, so it never needs to know about plates, units or steps itself.
//
// A tap on − or + changes the widget's own copy at once (Android: WidgetLogger.java in a
// broadcast receiver; iPhone: an App Intent in the widget extension). Log set queues an event,
// { id, type: 'setDone', wid, exId, entryIdx, setIdx, w, r, sec, at }, and moves the widget on to
// the next set. The app applies the queue when it runs (applyWidgetEvents): through the workout
// screen's own tick when that screen is open (rest timer, PR check), else straight into the
// stored workout. Each event once, by its id, and only then acknowledged.
//
// Text only: no exercise animations or pictures (Gym visual licence). Phone app only.
import { MOBILE, nativePlatform } from './mobile.ts'
import { EXIDX } from './exercises.ts'
import { t } from './i18n.ts'
import { fmtNum, exerciseNameText } from './format.ts'
import { modeOf, isBw, repStep, bestWeightForEntry } from './history.ts'
import { shownWeight, exUnitOf } from './ex-unit.ts'
import { isWarmupRow, isSideSet, syncSideAggregate } from './workout-model.ts'
import { upcomingSets } from './live-activity.ts'
import { weightLadder, LADDER, withNumbers } from './live-adjust.ts'
import { glanceOf, detailsFor, kindOf } from './live-glance.ts'
import { setValues, clip } from './live-tiles.ts'
import type { UpcomingSet } from './live-activity.ts'
import type { Glance } from './live-glance.ts'
import type { Entry, ExCfg, State, Workout } from '../types/model.ts'
export { weightLadder, LADDER }

/** A list the widget's − and + walk through: the values, their labels, and where it starts. */
export interface LoggerLadder {
  v: number[]
  t: string[]
  i: number
}
/** One set as the widget shows and steps it. */
export interface LoggerSet {
  k: string
  exId: string
  entryIdx: number
  setIdx: number
  name: string
  line: string
  mode: string
  sec?: { v: number; step: number }
  secLabel?: string
  w?: LoggerLadder
  wLabel?: string
  r?: { v: number; step: number }
  rLabel?: string
  info?: string
}
/** The widget's `logger` block. */
export interface Logger {
  wid: string
  sets: LoggerSet[]
  more: boolean
  labels: Record<'logSet' | 'allDone' | 'openApp' | 'less' | 'more', string>
}
/** A tap the widget queued (Log set). */
export interface WidgetEvent {
  id: string
  type?: string
  wid?: string
  exId?: unknown
  entryIdx: number
  setIdx: number
  w?: unknown
  r?: unknown
  sec?: unknown
  at?: unknown
}
/** The workout screen's own tick, while it is open. */
export interface WidgetHandlers {
  setDone(idx: number, setIdx: number, o: { at?: number | null }): void
}
/** The parts of the app store read here. */
interface StoreState {
  S?: State | null
  ready?: boolean
  update: (fn: (s: State) => void) => unknown
  saveNow?: () => unknown
}
interface StoreLike {
  getState: () => StoreState
  subscribe: (fn: (s: StoreState, prev: StoreState) => void) => () => void
}
interface WidgetBridge {
  drain(): Promise<{ events?: unknown[] } | null | undefined>
  ack(o: { ids: string[] }): Promise<unknown>
  addListener(ev: 'widgetEvent', fn: () => void): Promise<{ remove?: () => unknown }>
}
type GetState = () => StoreState | null | undefined

// The set now and this many after it: enough for a few Log set taps with the app asleep.
export const LOGGER_AHEAD = 5
// Steps either side of the set's weight the widget can walk without the app.
export const SEC_STEP = 5
const APPLIED_KEY = 'gym_widget_applied'
const APPLIED_MAX = 300

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** One set as the widget shows and steps it, or null for one it cannot log (cardio). */
export function loggerSet(
  S: State,
  A: Workout,
  { entryIdx, setIdx }: Pick<UpcomingSet, 'entryIdx' | 'setIdx'>
): LoggerSet | null {
  const e = A.entries[entryIdx]
  const s = e?.sets?.[setIdx]
  if (!e || !s) return null
  const cfg: ExCfg = { ...(e.target || {}), id: e.id }
  const mode = modeOf(cfg)
  if (mode === 'cardio') return null
  const unit = exUnitOf(S, e.id)
  const warm = !!isWarmupRow(s)
  const work = (e.sets || []).filter(x => !isWarmupRow(x))
  const n = warm ? (e.sets || []).filter(isWarmupRow).indexOf(s) + 1 : work.indexOf(s) + 1
  const out: LoggerSet = {
    k: `${A.id || ''}:${entryIdx}:${setIdx}`,
    exId: String(e.id),
    entryIdx,
    setIdx,
    name: EXIDX[e.id] ? exerciseNameText(EXIDX[e.id]) : String(cfg.name || e.name || e.id),
    line: warm ? t('Warm-up') + ' ' + n : t('Set {0} of {1}', n, work.length),
    mode
  }
  // A timed hold's optional weight is left alone: it logs the seconds.
  if (mode === 'time') {
    out.sec = { v: Math.max(0, Math.round(num(s.sec) ?? num(cfg.sec) ?? 30)), step: SEC_STEP }
    out.secLabel = t('Seconds')
    return out
  }
  const lad = weightLadder(S, cfg, s.w)
  out.w = { v: lad.v, t: lad.v.map(x => `${fmtNum(shownWeight(S, e.id, x))} ${unit}`), i: lad.i }
  out.wLabel = isBw(cfg) ? t('Added') : t('Weight')
  out.r = { v: Math.max(0, Math.round(num(s.r) ?? num(cfg.reps) ?? 0)), step: repStep(cfg) }
  out.rLabel = t('Reps')
  return out
}

/** The widget's `logger` block, or null when no workout is running here. */
export function buildLogger(S: State | null | undefined): Logger | null {
  const A = S?.active
  if (!S || !A || !Array.isArray(A.entries) || !A.entries.length || A.editingWorkoutId) return null
  const sets: LoggerSet[] = []
  const up = upcomingSets(S)
  // The set's details from Settings > Workout > Live widget (lib/live-glance.ts), as one short
  // line under it: "RIR 2 · 2 more reps for a record". Only the set's own: a widget line waits for
  // the next update, so a heart rate there would be old news.
  let G: Glance | null = null
  try {
    G = glanceOf(S)
  } catch {
    G = null
  }
  for (const x of up) {
    if (sets.length > LOGGER_AHEAD) break
    let v = null
    try {
      v = loggerSet(S, A, x)
    } catch {
      v = null
    }
    if (v && G) {
      try {
        const e = A.entries[x.entryIdx]
        const keys = detailsFor(G, kindOf(e, e?.sets[x.setIdx])).map(k => (k === 'record' ? 'pr' : k))
        const own: Record<string, string | null | undefined> = keys.length
          ? setValues(S, A, x.entryIdx, x.setIdx, keys)
          : {}
        if (own.partner) own.partner = t('Superset with {0}', own.partner)
        const info = keys
          .map(k => own[k])
          .filter(Boolean)
          .join(' · ')
        if (info) v.info = clip(info, 80)
      } catch {
        /* the set without its line */
      }
    }
    // A cardio set waits for the app: the widget stops at it.
    if (!v) break
    sets.push(v)
  }
  return {
    wid: String(A.id || ''),
    sets,
    // Sets are left after the ones carried: once those are logged the widget says to open the app.
    more: up.length > sets.length,
    labels: {
      logSet: t('Log set'),
      allDone: t('All sets done'),
      openApp: t('Open ForkLift for the next set'),
      less: t('Decrease'),
      more: t('Increase')
    }
  }
}

/* ---------- applying the widget's taps ---------- */

let handlers: WidgetHandlers | null = null // the workout screen's, while it is open: setDone (its own tick)
const readApplied = (): string[] => {
  try {
    return (JSON.parse(localStorage.getItem(APPLIED_KEY) as string) as string[] | null) || []
  } catch {
    return []
  }
}
const writeApplied = (ids: string[]) => {
  try {
    localStorage.setItem(APPLIED_KEY, JSON.stringify(ids.slice(-APPLIED_MAX)))
  } catch {
    /* the queue's ack is what counts */
  }
}

function entryIndexOf(A: Workout, ev: WidgetEvent): number {
  const at = A.entries[ev.entryIdx]
  if (at && String(at.id) === String(ev.exId)) return ev.entryIdx
  return A.entries.findIndex(e => String(e.id) === String(ev.exId))
}

/**
 * One widget tick applied to a store draft `s` without the workout screen: the numbers, the tick,
 * when it happened, and the exercise's best weight once all its sets are done (as the screen's own
 * tick does). Returns false when there is nothing to do (another workout, a set gone or done).
 */
export function applyWidgetSet(s: State | null | undefined, ev: WidgetEvent): boolean {
  const A = s?.active
  if (!A || !Array.isArray(A.entries) || A.editingWorkoutId || (ev.wid && String(A.id) !== String(ev.wid))) return false
  const idx = entryIndexOf(A, ev)
  const e = idx >= 0 ? A.entries[idx] : null
  const row = e?.sets?.[ev.setIdx]
  if (!s || !e || !row || row.done) return false
  let next = withNumbers(row, { w: num(ev.w), r: num(ev.r), sec: num(ev.sec) })
  if (isSideSet(next))
    next = syncSideAggregate({
      ...next,
      sides: { L: { ...next.sides.L, done: true }, R: { ...next.sides.R, done: true } }
    })
  next = { ...next, done: true, at: num(ev.at) || Date.now() }
  delete next.planSec
  const sets = e.sets.map((x, i) => (i === ev.setIdx ? next : x))
  const entry: Entry = { ...e, sets }
  if (sets.every(x => x.done)) entry.topW = bestWeightForEntry(entry) || null
  s.active = { ...A, entries: A.entries.map((x, i) => (i === idx ? entry : x)) }
  return true
}

/**
 * Applies the events not applied yet, in order, and returns the ids done with: applied now,
 * applied before, or about a workout that is not running any more.
 */
export function applyWidgetEvents(events: unknown, getState: GetState): string[] {
  if (!Array.isArray(events)) return []
  const applied = readApplied()
  const done: string[] = []
  for (const ev of events as (WidgetEvent | null)[]) {
    if (!ev || typeof ev.id !== 'string') continue
    if (applied.includes(ev.id)) {
      done.push(ev.id)
      continue
    }
    const st = getState()
    const A = st?.S?.active
    if (
      st &&
      ev.type === 'setDone' &&
      A &&
      Array.isArray(A.entries) &&
      !A.editingWorkoutId &&
      (!ev.wid || ev.wid === String(A.id))
    ) {
      const idx = entryIndexOf(A, ev)
      const set = idx >= 0 ? A.entries[idx]?.sets?.[ev.setIdx] : null
      if (set && !set.done) {
        if (handlers) {
          // The numbers first, then the screen's own tick (rest timer, the end-of-workout sheet).
          st.update(s => {
            const a = s.active!
            const nums = { w: num(ev.w), r: num(ev.r), sec: num(ev.sec) }
            s.active = {
              ...a,
              entries: a.entries.map((x, k) =>
                k === idx ? { ...x, sets: x.sets.map((y, i) => (i === ev.setIdx ? withNumbers(y, nums) : y)) } : x
              )
            }
          })
          handlers.setDone(idx, ev.setIdx, { at: num(ev.at) })
        } else {
          st.update(s => {
            applyWidgetSet(s, ev)
          })
        }
      }
    }
    applied.push(ev.id)
    done.push(ev.id)
  }
  writeApplied(applied)
  return done
}

/** The workout screen hands over its tick while it is open. Returns the unbind. */
export function bindWidgetActions(h: WidgetHandlers): () => void {
  handlers = h
  void drainWidgetEvents()
  return () => {
    if (handlers === h) handlers = null
  }
}

/* ---------- the native queue ---------- */

let pluginP: Promise<{ WidgetBridge: WidgetBridge } | null> | null = null
// Inside an object: a Capacitor plugin proxy answers `then` (the Coach hang, #42).
const plugin = () =>
  pluginP ||
  (pluginP = (async () => {
    if (!MOBILE) return null
    const platform = await nativePlatform()
    if (platform !== 'ios' && platform !== 'android') return null
    const { registerPlugin } = await import('@capacitor/core')
    return { WidgetBridge: registerPlugin<WidgetBridge>('WidgetBridge') }
  })().catch(() => null))

let getStateRef: GetState | null = null
let draining: Promise<string[]> | null = null
const storeReady = () => getStateRef?.()?.ready !== false

/** Takes the widget's taps from the native queue, applies them, acks them once they are on disk. */
export function drainWidgetEvents(): Promise<string[]> {
  if (draining) return draining
  draining = (async () => {
    try {
      const p = await plugin()
      if (!p || !getStateRef || !storeReady()) return []
      const { events = [] } = (await p.WidgetBridge.drain()) || {}
      const done = applyWidgetEvents(events, getStateRef)
      if (done.length) await getStateRef()?.saveNow?.()
      if (done.length) await p.WidgetBridge.ack({ ids: done })
      return done
    } catch {
      return []
    } finally {
      draining = null
    }
  })()
  return draining
}

/**
 * Started once by the app: drains when the app starts, comes back to the front, the store has its
 * copy back, or the native side says a tap came in (Android, while the app runs). Resolves with
 * the stop function.
 */
export async function startWidgetActions({ useStore }: { useStore: StoreLike }): Promise<() => void> {
  const p = await plugin()
  if (!p) return () => {}
  getStateRef = () => useStore.getState()
  const off = useStore.subscribe((s, prev) => {
    if (s.ready && !prev.ready) void drainWidgetEvents()
  })
  const sub = await p.WidgetBridge.addListener('widgetEvent', () => {
    void drainWidgetEvents()
  }).catch(() => null)
  const onVisible = () => {
    if (document.visibilityState === 'visible') void drainWidgetEvents()
  }
  document.addEventListener('visibilitychange', onVisible)
  void drainWidgetEvents()
  return () => {
    off()
    sub?.remove?.()
    document.removeEventListener('visibilitychange', onVisible)
  }
}

// Test seams.
export function _setWidgetActionsForTest(bridge: WidgetBridge | null, getState?: GetState | null) {
  pluginP = Promise.resolve(bridge ? { WidgetBridge: bridge } : null)
  getStateRef = getState || null
}
export function _resetWidgetActions() {
  handlers = null
  pluginP = null
  getStateRef = null
  draining = null
}
