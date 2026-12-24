// Home and Stats are yours to arrange (Discord 2026-11-15, #1119): every card can be shown, folded
// to one line, or hidden, and moved up or down among its neighbours. Home is one list; Stats
// keeps its four parts (Overview, Body, Lifts, Effort) and a card moves inside its own part, so
// the sticky index above the page keeps meaning what it says.
//
// What is stored, with the rest of the profile (it syncs like any other setting):
//   S.layout = { home: { order: [ids], hidden: [ids], folded: [ids] }, stats: { ... } }
// Nothing stored means the page as it always was. An id the list does not know (a card from a
// newer version, or one that was removed) is ignored, and a card that is not in `order` yet
// (new in this version) keeps its built-in place, so an update never drops a card off the page.
//
// The labels are existing strings, translated where they are shown (t(label)). `needs` is the
// area (core/modules.ts) a card belongs to: in a build without it the card is not offered at all.

import { isOn } from '@forklift/core/modules'
import { dayOf } from '@forklift/core/time'

export type Page = 'home' | 'stats'
export type CardShown = 'shown' | 'folded' | 'hidden'
/** What the layout reads and writes of the profile. */
export interface LayoutState {
  layout?: unknown
  statsLinksOff?: unknown
  recoveryHintDay?: string | null
  dailyFormDay?: string | null
  /** The Body weight card's switch from before there was a layout. */
  showWeightCard?: boolean
}
type S = LayoutState | null | undefined
/** One card a page can show. */
export interface PageCard {
  id: string
  label: string
  /** The module the card belongs to (core/modules.ts). */
  needs?: string
  /** The setting that hid it before there was a layout. */
  legacy?: 'showWeightCard'
  group?: string | ((S: unknown) => string)
}
interface PageLayout {
  order: string[]
  hidden: string[]
  folded: string[]
}

export const PAGES: Record<Page, PageCard[]> = {
  home: [
    // The week and today's session (views/Home.tsx), first until it is moved.
    { id: 'today', label: "Today's workout" },
    // The daily check-in, while it is switched on (components/DailyCheckinCard.tsx).
    { id: 'howtoday', label: 'Daily check-in', needs: 'health' },
    { id: 'recovery', label: 'Recovery tips', needs: 'health' },
    // A walk the watch noticed, while one waits for a yes or a no (components/WalkCard.tsx).
    { id: 'walks', label: 'Walks to add', needs: 'health' },
    { id: 'deload', label: 'Deload week' },
    { id: 'checkin', label: 'Check in', needs: 'checkin' },
    // Last night's and today's vitals (#241); the full card with its insights is on Stats.
    { id: 'dailyform', label: 'Daily form', needs: 'health' },
    // Settings → Look & Home has had a switch for this card since v1.3: it stays the one truth.
    { id: 'bodyweight', label: 'Body weight', legacy: 'showWeightCard', needs: 'body' },
    // Today's food from the diary (components/FoodHome.tsx), beside the body weight.
    { id: 'food', label: 'Food today' },
    { id: 'week', label: 'This week' }
  ],
  stats: [
    { id: 'totals', label: 'Totals', group: 'overview' },
    { id: 'dailyform', label: 'Daily form', group: 'overview', needs: 'health' },
    { id: 'cardio', label: 'Cardio', group: 'overview' },
    // Minutes in the heart rate zones, once the server has readings (views/stats/HeartZonesCard.tsx).
    { id: 'heartzones', label: 'Heart rate zones', group: 'overview', needs: 'health' },
    { id: 'activity', label: 'Activity', group: 'overview' },
    { id: 'recent', label: 'Recent workouts', group: 'overview' },
    { id: 'foodweight', label: 'Food and weight', group: 'body', needs: 'body' },
    { id: 'bodyweight', label: 'Body weight', group: 'body', needs: 'body' },
    { id: 'progress', label: 'Exercise progress', group: 'lifts' },
    { id: 'muscles', label: 'Sets per muscle', group: 'lifts' },
    { id: 'strength', label: 'Strength levels', group: 'lifts', needs: 'strength' },
    { id: 'effort', label: 'Effort', group: 'effort', needs: 'effort' },
    { id: 'time', label: 'Time per exercise', group: 'effort' },
    // The list of pages behind Stats (Journal, Tools, …): under Body, or at the end of Lifts when
    // the Body module is off. Its rows can be switched off one by one too (STATS_LINKS).
    { id: 'links', label: 'More', group: S => (isOn(S, 'body') ? 'body' : 'lifts') }
  ]
}

const cardsOf = (page: string): PageCard[] => (Object.hasOwn(PAGES, page) ? PAGES[page as Page] : [])
const objectOf = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {}

/** The part of the page a card sits in; a few follow the profile (the More list follows Body). */
export const groupOf = (c: PageCard | null | undefined, S: unknown): string | undefined =>
  typeof c?.group === 'function' ? c.group(S) : c?.group

// The rows of Stats' More list, each one yours to keep or drop (owner 2026-11-24). Stored as the
// ids switched off, S.statsLinksOff, so a row new in a later version shows up on its own.
export const STATS_LINKS: { id: string; label: string; needs?: string }[] = [
  { id: 'measurements', label: 'Body measurements', needs: 'body' },
  { id: 'balance', label: 'Structural balance' },
  { id: 'journal', label: 'Journal' },
  { id: 'tools', label: 'Tools' }
]
const linksOff = (S: S): string[] => list(S?.statsLinksOff)
/** Whether a row of the More list is kept. */
export const linkShown = (S: S, id: string): boolean => !linksOff(S).includes(id)
/** Keeps or drops a row of the More list. Mutates the draft `s`. */
export function setLinkShown(s: LayoutState, id: string, on: boolean): void {
  const off = linksOff(s).filter(x => x !== id)
  s.statsLinksOff = on ? off : [...off, id]
}

export const GROUP_LABELS: Record<string, string> = {
  overview: 'Overview',
  body: 'Body',
  lifts: 'Lifts',
  effort: 'Effort'
}

const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** The stored layout of a page, cleaned: three lists of known ids, never undefined. */
export function layoutOf(S: S, page: string): PageLayout {
  const known = new Set(cardsOf(page).map(c => c.id))
  const raw = objectOf(objectOf(S?.layout)[page])
  const only = (v: unknown): string[] => [...new Set(list(v).filter(id => known.has(id)))]
  const hidden = only(raw.hidden)
  for (const c of cardsOf(page)) if (c.legacy && S?.[c.legacy] === false && !hidden.includes(c.id)) hidden.push(c.id)
  return { order: only(raw.order), hidden, folded: only(raw.folded).filter(id => !hidden.includes(id)) }
}

/** 'shown', 'folded' or 'hidden'. */
export function cardState(S: S, page: string, id: string): CardShown {
  const l = layoutOf(S, page)
  return l.hidden.includes(id) ? 'hidden' : l.folded.includes(id) ? 'folded' : 'shown'
}

/**
 * Every card of the page in the order it is drawn. Cards the person moved come in their stored
 * order; a card that is not in the stored order sits after the built-in neighbour before it.
 */
export function orderedCards(S: S, page: string): PageCard[] {
  const cards = cardsOf(page)
  const { order } = layoutOf(S, page)
  if (!order.length) return cards
  const byId = new Map(cards.map(c => [c.id, c]))
  const out = order.map(id => byId.get(id)).filter((c): c is PageCard => !!c)
  cards.forEach((c, i) => {
    if (order.includes(c.id)) return
    // after the nearest built-in predecessor that is already placed, else at the front
    let at = 0
    for (let j = i - 1; j >= 0; j--) {
      const k = out.findIndex(o => o === cards[j])
      if (k >= 0) {
        at = k + 1
        break
      }
    }
    out.splice(at, 0, c)
  })
  return out
}

/** The ids of `ids` (the cards a view can draw right now) in drawing order, hidden ones left out. */
export function arrange(S: S, page: string, ids: Iterable<string>): string[] {
  const have = new Set(ids)
  const { hidden } = layoutOf(S, page)
  return orderedCards(S, page)
    .map(c => c.id)
    .filter(id => have.has(id) && !hidden.includes(id))
}

/**
 * True when every card of this part of the page is hidden, or `empty` for now: the part and its index
 * entry go too.
 */
export function groupHidden(S: S, page: string, group: string, empty: readonly string[] = []): boolean {
  const { hidden } = layoutOf(S, page)
  const mine = cardsOf(page).filter(c => groupOf(c, S) === group)
  return mine.length > 0 && mine.every(c => hidden.includes(c.id) || empty.includes(c.id))
}

/** True when the person changed anything on this page. */
export function isCustom(S: S, page: string): boolean {
  const l = layoutOf(S, page)
  return (
    l.order.length > 0 || l.hidden.length > 0 || l.folded.length > 0 || (page === 'stats' && linksOff(S).length > 0)
  )
}

// The writers below change the draft `s` in place (useStore's update(s => …)).
function slot(s: LayoutState, page: string): PageLayout {
  const l = layoutOf(s, page)
  s.layout = { ...objectOf(s.layout), [page]: l }
  return l
}

// Some Home cards also have their own × that puts them away for a while: the recovery tip and the daily
// check-in for today (S.recoveryHintDay, S.dailyFormDay). Such a
// card drew nothing, so the sheet left it out and nothing brought it back (Discord 2026-11-20).
// The sheet now lists it as hidden, says until when, and Show clears the ×.
const DISMISS: Record<
  string,
  Record<string, { on: (S: LayoutState, now: Date) => boolean; clear: (s: LayoutState) => void; note: string }>
> = {
  home: {
    recovery: {
      on: (S, now) => S.recoveryHintDay === dayOf(now.getTime()),
      clear: s => {
        s.recoveryHintDay = null
      },
      note: 'Hidden for today. Back tomorrow.'
    },
    howtoday: {
      on: (S, now) => S.dailyFormDay === dayOf(now.getTime()),
      clear: s => {
        s.dailyFormDay = null
      },
      note: 'Hidden for today. Back tomorrow.'
    }
  }
}

/** The note (an English string, t() it) for a card put away with its own ×, or null. */
export function dismissedNote(S: S, page: string, id: string, now: Date = new Date()): string | null {
  const d = DISMISS[page]?.[id]
  return d && S && d.on(S, now) ? d.note : null
}

/** Brings back every card of the page that its own × put away. Mutates the draft `s`. */
export function clearDismissed(s: LayoutState, page: string, id?: string | null): void {
  for (const [k, d] of Object.entries(DISMISS[page] ?? {})) if (id == null || id === k) d.clear(s)
}

export function setCardState(s: LayoutState, page: string, id: string, state: CardShown): void {
  if (state !== 'hidden') clearDismissed(s, page, id)
  const l = slot(s, page)
  l.hidden = l.hidden.filter(x => x !== id)
  l.folded = l.folded.filter(x => x !== id)
  const legacy = cardsOf(page).find(c => c.id === id)?.legacy
  if (legacy) s[legacy] = state !== 'hidden'
  else if (state === 'hidden') l.hidden.push(id)
  if (state === 'folded') l.folded.push(id)
}

/**
 * Puts a card where `targetId` is, among the whole page's order: after it when it came from
 * above, before it when it came from below (one drag in the Customize sheet). Cards between them
 * that the sheet does not list keep their places relative to each other.
 */
export function placeCard(s: LayoutState, page: string, id: string, targetId: string): boolean {
  const ids = orderedCards(s, page).map(c => c.id)
  const a = ids.indexOf(id),
    b = ids.indexOf(targetId)
  if (a < 0 || b < 0 || a === b) return false
  ids.splice(a, 1)
  ids.splice(b, 0, id)
  slot(s, page).order = ids
  return true
}

export function resetLayout(s: LayoutState, page: string): void {
  if (page === 'stats') delete s.statsLinksOff
  if (!s.layout || typeof s.layout !== 'object') return
  const { [page]: _gone, ...rest } = s.layout as Record<string, unknown>
  s.layout = rest
  for (const c of cardsOf(page)) if (c.legacy) s[c.legacy] = true
  clearDismissed(s, page)
}
