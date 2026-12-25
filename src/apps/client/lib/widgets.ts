// The phone app's Home Screen widgets, the page's side. Native: WidgetBridgePlugin.java keeps what
// this builds in SharedPreferences and redraws the widgets (OpenGymWidgetProvider.java).
//
// A widget runs without the app, so the page hands it a small snapshot whenever something it shows
// changes: the plan for today and the coming week (so the widget can turn the page at midnight on
// its own), this week's progress, the last PR, and a workout that is running. Its
// words and the accent are the app's, so the widgets look
// and talk like the app. Text only: no exercise animations or pictures (Gym visual licence).
//
// Since v1.4.4 (v 2) it also carries one block per thing a configurable widget can show
// ("What to show": this week, weight goal, next workout, records, volume), each with its words
// ready to draw. A widget that finds a block null shows nothing of it.
//
// Since v1.4.5 it also has `logger`: the running workout's next sets, so the widget can log one
// (lib/widget-logger.ts).
//
// Phone app only. Nothing here runs on the web.
import { isAndroid } from './mobile.ts'
import { EXIDX } from '@forklift/core/exercises'
import { t, tn, dateLocale } from '@forklift/core/i18n'
import { liveRows } from '@forklift/core/cut-sets'
import { effectiveRoutineIds, exLine, bestWeightForEntry, sessionVolume, lastBW } from '@forklift/core/history'
import { deriveSessionName } from './session-merge.ts'
import { queueOf } from '@forklift/core/queue'
import { weekCount, workoutsLeft } from '@forklift/core/week-left'
import { nextUp, todaysRoutineIds } from '@forklift/core/next-up'
import {
  todayISO,
  isoOf,
  fmtDate,
  fmtNum,
  weekStartOf,
  startOfWeek,
  weekKey,
  exerciseNameText
} from '@forklift/core/format'
import { accentPair, lookOf } from '@forklift/theme'
import { speedUnitOf } from '@forklift/core/speed'
import { isOn } from '@forklift/core/modules'
import { viewTarget, exUnitOf, shownWeight } from '@forklift/core/ex-unit'
import { addDays, noonOf } from '@forklift/core/time'
import { buildLogger, type Logger } from './widget-logger.ts'
import type { ExCfg, Routine, State, Workout } from '@forklift/core/model'
import type { StoreState } from '../store/useStore.ts'

/** What a day trains: its name and what the widget starts. */
interface Session {
  name: string
  ids: string[]
}
/** One day of the plan on the widget; exercises and done only for today, `next` only for the days after it. */
export interface WidgetDay {
  iso: string
  weekday: string
  name: string | null
  ids?: string[]
  count: number
  exercises?: { name: string; line: string }[]
  done?: boolean
  /** The next workout as that day will have it when nothing was trained before it. */
  next?: NextWorkout | null
}
/** `iso` and `weekday` are null for one without a day: it is next in the loop whenever you train. */
interface NextWorkout extends Session {
  iso: string | null
  weekday: string | null
  today: boolean
  count: number
}
export interface WidgetPR {
  name: string
  value: string
  d: string | null
}
/** What the app's store gives the widget sync: the zustand store or a test's fake of it. */
export interface WidgetStore {
  getState: () => Pick<StoreState, 'S' | 'tourSandbox'>
  subscribe: (fn: (s: Pick<StoreState, 'S'>, prev: Pick<StoreState, 'S'>) => void) => () => void
}
interface WidgetBridge {
  write: (o: { json: string }) => Promise<unknown>
}

export const WIDGET_SNAPSHOT_VERSION = 2
// What the weight goal's little curve draws: the last weigh-ins.
export const WIDGET_TREND_POINTS = 7
// Today and the week after it: enough for "next workout" to still be right a few days on.
export const WIDGET_DAYS = 8
// What the large widget lists of today's plan.
export const WIDGET_EXERCISES_MAX = 8
const WRITE_DEBOUNCE_MS = 1000

// Title-cased as the app shows it; a widget has no CSS to do it (core/format.ts exerciseNameText).
const nameOfCfg = (cfg: Partial<ExCfg> & { n?: unknown }) => {
  const ex = cfg?.id ? EXIDX[cfg.id] : undefined
  return ex ? exerciseNameText(ex) : String(cfg?.name || cfg?.n || cfg?.id || '')
}
const routineIdsOf = (w: Partial<Workout> | null | undefined): string[] =>
  Array.isArray(w?.routineIds) ? w.routineIds : w?.routineId ? [w.routineId] : []
const shift = (iso: string, days: number) => addDays(iso, days)

const routinesOf = (S: State, ids: string[]): Routine[] =>
  ids.map(id => S.routines.find(r => r.id === id)).filter((r): r is Routine => !!r)
// Those with something to train; none when the profile cannot be read.
function withExercises(S: State, ids: () => string[]): Routine[] {
  try {
    return routinesOf(S, ids()).filter(r => r.ex?.length)
  } catch {
    return []
  }
}
const sessionOf = (routines: Routine[]): Session => ({
  name: deriveSessionName(routines.map(r => r.name || '')) || '',
  ids: routines.map(r => r.id).filter(Boolean)
})
const weekdayName = (iso: string) => new Date(noonOf(iso)).toLocaleDateString(dateLocale(), { weekday: 'long' })
const countOf = (routines: Routine[]) => routines.reduce((n, r) => n + (r.ex?.length ?? 0), 0)

// Logged already (as the Home screen's today row says it): every routine of the day covered
// by a workout from today. A coach-queue session is never covered that way.
function trainedAlready(S: State, routines: Routine[], today: string): boolean {
  const queueIds = queueOf(S)?.ids ?? []
  const logged = (S.workouts || []).filter(w => w && w.d === today)
  return routines.every(r => !queueIds.includes(r.id) && logged.some(w => routineIdsOf(w).includes(r.id)))
}

// The next workout on the day `today`: that day's when it is not done yet, else what Home says is next up.
function nextOf(S: State, today: string): NextWorkout | null {
  const due = withExercises(S, () => todaysRoutineIds(S, today))
  if (due.length && !trainedAlready(S, due, today))
    return { ...sessionOf(due), iso: today, weekday: weekdayName(today), today: true, count: countOf(due) }
  try {
    const next = nextUp(S, today)
    const routines = routinesOf(S, next?.ids ?? [])
    if (!next || !routines.length) return null
    const { iso } = next
    // From a week from now on the weekday would be read as this week's (as Home's dayWord).
    const weekday = iso && (iso < addDays(today, 7) ? weekdayName(iso) : fmtDate(iso, true))
    return { ...sessionOf(routines), iso, weekday, today: false, count: countOf(routines) }
  } catch {
    return null
  }
}

// One day of the plan as the widget shows it. The exercises only for today: the other days are a
// name and a count, which is all a widget has room for. Today's are those Home shows for it (core/next-up.ts).
function dayOf(S: State, iso: string, today: string): WidgetDay {
  const routines = withExercises(S, () =>
    iso === today ? todaysRoutineIds(S, today) : effectiveRoutineIds(S, iso, today)
  )
  const day: WidgetDay = { iso, weekday: weekdayName(iso), name: null, count: 0 }
  if (iso !== today) day.next = nextOf(S, iso)
  if (!routines.length) return day
  Object.assign(day, sessionOf(routines), { count: countOf(routines) })
  if (iso === today) {
    const speed = speedUnitOf(S)
    day.exercises = routines
      .flatMap(r => r.ex || [])
      .slice(0, WIDGET_EXERCISES_MAX)
      .map(cfg => {
        let line = ''
        // In the exercise's own weight unit when it has one (#657).
        try {
          line = exLine(viewTarget(S, cfg.id, cfg), exUnitOf(S, cfg.id), speed)
        } catch {
          line = ''
        }
        return { name: nameOfCfg(cfg), line }
      })
    day.done = trainedAlready(S, routines, today)
  }
  return day
}

// The newest workout with a PR in it, and that lift's best weight there.
function lastPrOf(S: State): WidgetPR | null {
  const ws = (S.workouts || []).filter(w => w && Array.isArray(w.prs) && w.prs.length)
  if (!ws.length) return null
  const w = ws.reduce((a, b) =>
    (b.d || '') > (a.d || '') || ((b.d || '') === (a.d || '') && (b.end || 0) > (a.end || 0)) ? b : a
  )
  const id = w.prs![0]!
  const entry = (w.entries || []).find(e => e && e.id === id)
  const name = EXIDX[id] ? exerciseNameText(EXIDX[id]) : String(entry?.target?.name || entry?.name || id)
  let best = 0
  try {
    best = entry ? bestWeightForEntry(entry) : 0
  } catch {
    best = 0
  }
  return { name, value: best > 0 ? `${fmtNum(shownWeight(S, id, best))} ${exUnitOf(S, id)}` : '', d: w.d || null }
}

function activeOf(S: State) {
  const A = S.active
  if (!A || !Array.isArray(A.entries) || A.editingWorkoutId) return null
  let done = 0,
    total = 0
  for (const e of A.entries)
    for (const s of liveRows(e)) {
      total++
      if (s?.done) done++
    }
  return { id: A.id || null, name: A.name || '', start: typeof A.start === 'number' ? A.start : null, done, total }
}

const round1 = (n: number) => Math.round(n * 10) / 10
// 12400 → "12.4k", 980 → "980": a widget has room for four or five characters.
const compact = (n: number) => (n >= 10000 ? fmtNum(round1(n / 1000)) + 'k' : fmtNum(Math.round(n)))

// The weight goal: the last weigh-in, the goal, how far to go, the last few weigh-ins.
function weightOf(S: State) {
  const last = lastBW(S)
  if (!last || last.w == null || !Number.isFinite(last.w)) return null
  const unit = S.unit === 'lb' ? 'lb' : 'kg'
  const target = S.targetW
  const goal = typeof target === 'number' && Number.isFinite(target) && target > 0 ? target : null
  const toGo = goal == null ? null : round1(Math.abs(last.w - goal))
  const trend = (S.bodyweight ?? [])
    .slice(-WIDGET_TREND_POINTS)
    .map(b => b?.w)
    .filter((w): w is number => Number.isFinite(w))
  return {
    current: last.w,
    goal,
    toGo,
    unit,
    trend,
    currentText: `${fmtNum(last.w)} ${unit}`,
    goalText: goal == null ? null : `${fmtNum(goal)} ${unit}`,
    // Within a tenth of the unit counts as there: a scale shows no finer.
    line:
      goal == null || toGo == null
        ? t('No goal set')
        : toGo < 0.1
          ? t('Goal reached')
          : t('{0} to go', `${fmtNum(toGo)} ${unit}`)
  }
}

// PRs this calendar month, and the last one.
function recordsOf(S: State, today: string) {
  const month = today.slice(0, 7)
  let n = 0
  for (const w of S.workouts)
    if (w && typeof w.d === 'string' && w.d.startsWith(month) && Array.isArray(w.prs)) n += w.prs.length
  return { month: n, monthLine: tn('{0} PR this month', '{0} PRs this month', n), last: lastPrOf(S) }
}

// Volume this week against all of last week, in the profile's unit, counted as Stats counts it.
function volumeOf(S: State, today: string) {
  const ws = weekStartOf(S)
  const cur = weekKey(today, ws),
    prev = weekKey(shift(cur, -7), ws)
  let now = 0,
    before = 0
  for (const w of S.workouts) {
    if (!w || typeof w.d !== 'string') continue
    const k = weekKey(w.d, ws)
    if (k !== cur && k !== prev) continue
    let v = 0
    try {
      v = sessionVolume(w, S)
    } catch {
      v = 0
    }
    if (k === cur) now += v
    else before += v
  }
  const unit = S.unit === 'lb' ? 'lb' : 'kg'
  const pct = before > 0 ? Math.round(((now - before) / before) * 100) : null
  return {
    now: Math.round(now),
    prev: Math.round(before),
    unit,
    pct,
    nowText: `${compact(now)} ${unit}`,
    prevText: `${compact(before)} ${unit}`,
    line:
      pct == null
        ? t('Last week: {0}', `${compact(before)} ${unit}`)
        : t('{0} vs last week', (pct > 0 ? '+' : '') + pct + '%')
  }
}

/** Everything the widgets show, as plain JSON (the `today` argument pins the clock for tests). */
export function buildWidgetSnapshot(S: State | null | undefined, { today = todayISO() }: { today?: string } = {}) {
  const st: State = {
    ...S!,
    routines: S?.routines || [],
    week: S?.week || {},
    dayPlan: S?.dayPlan || {},
    workouts: S?.workouts || [],
    bodyweight: Array.isArray(S?.bodyweight) ? S.bodyweight : []
  }
  const days: WidgetDay[] = []
  for (let i = 0; i < WIDGET_DAYS; i++) days.push(dayOf(st, shift(today, i), today))
  let week = { done: 0, planned: 0 }
  try {
    week = weekCount(st, today)
  } catch {
    /* the widget shows no fraction then */
  }
  const ws = weekStartOf(st)
  const weekFrom = isoOf(startOfWeek(today, ws))
  const pair = accentPair(lookOf(S))
  return {
    v: WIDGET_SNAPSHOT_VERSION,
    today,
    weekFrom,
    weekUntil: shift(weekFrom, 7),
    unit: st.unit === 'lb' ? 'lb' : 'kg',
    accent: pair.accent,
    ink: pair.ink,
    days,
    // `planned` 0, as in a loop (#620): the widget shows the number done alone.
    week: { done: week.done || 0, planned: week.planned || 0 },
    // v1.4.5 (#753): what is left of the week's plan, { left, of }, or null with no plan (a
    // loop has none, #620). The native widgets do not read it yet.
    weekLeft: (() => {
      try {
        const l = workoutsLeft(st, today)
        return l ? { left: l.left, of: l.of } : null
      } catch {
        return null
      }
    })(),
    lastPR: lastPrOf(st),
    active: activeOf(st),
    // v1.4.5: the set to log from the widget, with what its − and + step through (lib/widget-logger.ts).
    // Null with no workout running; a widget from before ignores it.
    logger: ((): Logger | null => {
      try {
        return buildLogger(st)
      } catch {
        return null
      }
    })(),
    // v 2: the configurable widget's blocks.
    // A build without the Body area (core/modules.ts) leaves the weight block empty (the widget skips a null).
    weight: isOn(st, 'body') ? weightOf(st) : null,
    next: nextOf(st, today),
    records: recordsOf(st, today),
    volume: volumeOf(st, today),
    labels: {
      today: t('Today'),
      restDay: t('Rest day'),
      upNext: t('Up next'),
      thisWeek: t('This week'),
      lastPR: t('Last PR'),
      done: t('Done'),
      running: t('Workout running'),
      weightGoal: t('Weight goal'),
      nextWorkout: t('Next workout'),
      records: t('Records'),
      volume: t('Volume'),
      nothingPlanned: t('Nothing planned'),
      noWeighIn: t('No weigh-ins yet'),
      startNow: t('Start'),
      // Android's "What to show" screen (OpenGymWidgetConfigure.java).
      whatToShow: t('What to show'),
      secondThing: t('And beside it'),
      kinds: {
        week: t('This week'),
        weight: t('Weight goal'),
        next: t('Next workout'),
        records: t('Records'),
        volume: t('Volume')
      }
    }
  }
}

/* ---------- the native plugin ---------- */

let pluginP: Promise<{ WidgetBridge: WidgetBridge } | null> | null = null
// Inside an object: a Capacitor plugin proxy answers `then` (lib/rest-alert.ts, the Coach hang #42).
const widgetPlugin = () =>
  pluginP ||
  (pluginP = (async () => {
    if (!(await isAndroid())) return null
    const { registerPlugin } = await import('@capacitor/core')
    return { WidgetBridge: registerPlugin<WidgetBridge>('WidgetBridge') }
  })().catch(() => null))

/**
 * Started once by the app: writes the snapshot when what it shows changes (debounced, and only
 * when it differs from the last one written), and again when the app comes back, which may be on
 * another day. Resolves with the stop function.
 */
export async function startWidgetSync({ useStore }: { useStore: WidgetStore }): Promise<() => void> {
  const p = await widgetPlugin()
  if (!p) return () => {}
  let last: string | null = null,
    tm: ReturnType<typeof setTimeout> | null = null
  const write = async () => {
    tm = null
    if (useStore.getState().tourSandbox) return
    try {
      const json = JSON.stringify(buildWidgetSnapshot(useStore.getState().S))
      if (json === last) return
      await p.WidgetBridge.write({ json })
      last = json
    } catch {
      /* not now: the next change writes it */
    }
  }
  // The tour's practice workout (useStore enterTourSandbox) is left off the widgets.
  const schedule = () => {
    if (useStore.getState().tourSandbox) return
    clearTimeout(tm ?? undefined)
    tm = setTimeout(() => void write(), WRITE_DEBOUNCE_MS)
  }
  const off = useStore.subscribe((s, prev) => {
    if (s.S !== prev.S) schedule()
  })
  const onVisible = () => {
    if (document.visibilityState === 'visible') schedule()
  }
  document.addEventListener('visibilitychange', onVisible)
  void write()
  return () => {
    off()
    clearTimeout(tm ?? undefined)
    document.removeEventListener('visibilitychange', onVisible)
  }
}

// Test seams.
export function _setWidgetPluginForTest(plugin: WidgetBridge | null) {
  pluginP = Promise.resolve(plugin ? { WidgetBridge: plugin } : null)
}
export function _resetWidgets() {
  pluginP = null
}
