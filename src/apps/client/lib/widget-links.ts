// A tap on a Home Screen widget opens the app with a link of its own:
//
//   forklift://home          Home
//   forklift://stats         Stats (the streak, the records, the volume)
//   forklift://weigh-in      Home with the weigh-in sheet open
//   forklift://start?r=a,b   starts the next planned workout (those routines), or goes back to
//                           the one already running
//   forklift://weigh-in?w=78.2[&u=kg]   the weigh-in sheet with that weight in (Assistant, lib/voice.ts)
//   forklift://start?today=1 today's plan as the app has it (Assistant, the long-press shortcut)
//   forklift://start?do=finish  the running workout with its Finish sheet open (the live widget's
//                           Finish button: saving asks what to keep, so it needs the app)
//   forklift://food?date=D  the diary on that day; &open=supplements the supplements of that day,
//                           &open=add&meal=M adding to that meal, &open=reminders the reminder
//                           times in Settings, Food (the food reminders, lib/food-reminders.ts)
//
// Android: the widget's PendingIntent, an explicit intent to MainActivity carrying the
// same link as its data (OpenGymWidgetProvider.java). Capacitor's App plugin hands it to the page
// as appUrlOpen, or as the launch URL when the tap started the app.
//
// Any app could open such a link too. None of them does more than a tap in the app would: a
// start only starts routines the profile has, and still goes through the weigh-in step, a
// weigh-in link only fills the sheet in, saved by a tap on Save, and Finish only opens its sheet.
import { MOBILE } from './mobile.ts'
import { isDay } from '@forklift/core/time'
import { parseSpokenWeight, convertWeight, weightInRange } from './voice.ts'
import type { State } from '@forklift/core/model'

/** What a widget link asks for (parseWidgetLink). */
export interface WidgetTarget {
  to?: string
  action?: 'weigh-in' | 'start'
  w?: number
  unit?: 'kg' | 'lb' | null
  ids?: string[]
  finish?: boolean
  today?: boolean
}
/** The app's own flows a link runs through. */
export interface WidgetLinkDeps {
  getS: () => Partial<State> | null | undefined
  nav: (to: string) => void
  navToWorkout: () => void
  startFlow: (ids: string[]) => void
  bwSheet: (o?: { initial: number }) => void
  todayIds?: ((S: Partial<State>) => string[]) | null
  finishSheet?: (() => void) | null
}

const search = (q: Record<string, string>): string => {
  const s = new URLSearchParams(q).toString()
  return s ? '?' + s : ''
}

/** forklift://weigh-in: the sheet, with a weight in when the link says one. */
function weighInLink(q: URLSearchParams): WidgetTarget {
  const w = parseSpokenWeight(q.get('w') || '')
  if (!w) return { action: 'weigh-in' }
  const u = (q.get('u') || '').toLowerCase()
  return {
    action: 'weigh-in',
    w: w.w,
    unit: w.unit || (u === 'lb' || u === 'lbs' ? 'lb' : u === 'kg' ? 'kg' : null)
  }
}

/** forklift://food: the diary, the supplements or adding to a meal, on a day, or the reminder times (the food reminders). */
function foodLink(q: URLSearchParams): WidgetTarget {
  const date = q.get('date')
  const day: Record<string, string> = date && isDay(date) ? { date } : {}
  const meal = q.get('meal') || ''
  const open = q.get('open')
  if (open === 'reminders') return { to: '/settings/food' }
  if (open === 'supplements') return { to: '/food/supplements' + search(day) }
  if (open === 'add' && /^[a-z0-9_-]{1,32}$/i.test(meal)) return { to: '/food/add' + search({ ...day, meal }) }
  return { to: '/food' + search(day) }
}

/** What a link asks for, or null for anything that is not one of ours. */
export function parseWidgetLink(url: unknown): WidgetTarget | null {
  if (typeof url !== 'string') return null
  const m = /^forklift:\/\/([a-z-]+)\/?(?:\?(.*))?$/i.exec(url.trim())
  if (!m) return null
  const what = (m[1] as string).toLowerCase()
  const q = new URLSearchParams(m[2] || '')
  switch (what) {
    case 'home':
      return { to: '/' }
    case 'stats':
      return { to: '/stats' }
    case 'weigh-in':
      return weighInLink(q)
    case 'food':
      return foodLink(q)
    case 'start': {
      const ids = (q.get('r') || '')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
        .slice(0, 8)
      if (q.get('do') === 'finish' && !ids.length) return { action: 'start', ids, finish: true }
      return q.get('today') === '1' && !ids.length ? { action: 'start', ids, today: true } : { action: 'start', ids }
    }
    default:
      return null
  }
}

/**
 * Does what a link asks. `deps` are the app's own flows, passed in so this file needs neither the
 * router nor the sheets: { getS, nav, navToWorkout, startFlow, bwSheet, todayIds }.
 */
export function runWidgetLink(
  target: WidgetTarget | null | undefined,
  { getS, nav, navToWorkout, startFlow, bwSheet, todayIds, finishSheet }: WidgetLinkDeps
): boolean {
  if (!target) return false
  const S = getS() || {}
  if (target.to) {
    nav(target.to)
    return true
  }
  if (target.action === 'weigh-in') {
    nav('/')
    // A number from the assistant, in the profile's unit, fills the sheet in; one that cannot be
    // a body weight opens it as a tap would.
    const unit = S.unit === 'lb' ? 'lb' : 'kg'
    const w = target.w == null ? NaN : convertWeight(target.w, target.unit || unit, unit)
    bwSheet(weightInRange(w, unit) ? { initial: w } : undefined)
    return true
  }
  if (target.action === 'start') {
    // A session already running (or a saved one open for editing) wins, as on Home's today row.
    if (S.active) {
      navToWorkout()
      if (target.finish) finishSheet?.()
      return true
    }
    // Finish for a workout that is over already: nothing to start.
    if (target.finish) {
      nav('/')
      return true
    }
    const have = new Set((S.routines || []).map(r => r?.id))
    const asked = (target.today && todayIds ? todayIds(S) : target.ids) as string[]
    const ids = asked.filter(id => have.has(id))
    nav('/')
    if (ids.length) startFlow(ids)
    return true
  }
  return false
}

/** Listens for widget links (phone app only). Resolves with the stop function. */
export async function startWidgetLinks(deps: WidgetLinkDeps): Promise<() => void> {
  if (!MOBILE) return () => {}
  const { App } = await import('@capacitor/app')
  const run = (url: unknown): void => {
    try {
      runWidgetLink(parseWidgetLink(url), deps)
    } catch {
      /* a link that cannot run now is dropped */
    }
  }
  const h = await App.addListener('appUrlOpen', e => run(e?.url))
  try {
    const launch = await App.getLaunchUrl()
    if (launch?.url) run(launch.url)
  } catch {
    /* no launch URL */
  }
  return () => {
    try {
      void h?.remove()
    } catch {
      /* gone already */
    }
  }
}
