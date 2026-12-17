// The live workout widget, v2 (1.4.5): what the running workout shows away from the workout
// screen (Android's notification, the Home Screen widget's set line, and an optional strip in the
// app), worked out from the set you are on.
//
// v1 (lib/live-layout.ts) had people build each surface tile by tile. Nobody wants to do that
// between sets, and a list built for a bench press says nothing useful during a plank. So the
// content now follows the exercise and the moment:
//
//   kind   lift (weight × reps), band (reps with bands), hold (a timed set), cardio, carry
//   phase  work (a set to do), hold (a hold or its count-in running), rest, switch (a rest before
//          a new exercise), done (every set ticked)
//
// and the settings are a handful of plain choices (S.liveWidget):
//
//   { v: 2, look: 'clean' | 'detailed',
//     show: { heart, next, elapsed, effort, record, calories },
//     buttons: { adjust, addRest, nextEx, pause },
//     card,                                     // the strip on the workout screen
//     kinds: { lift: { d: [details], b: [buttons] }, ... } }   // "Customise", optional
//
// S.liveLayout (v1) is never written or deleted here: an older build reading a synced profile still
// finds what it knows. A profile with only v1 is read through migrateV1, which keeps every choice
// that has a meaning now. normalizeGlance is the one way in, so anything stored, synced or
// imported comes out valid.
import { modeOf, isBw } from '@forklift/core/history'
import { setBandsOf } from '@forklift/core/bands'
import { isSideSet, dropsOf, clustersOf } from '@forklift/core/workout-model'
import { normalizeLayout, presetMatches } from './live-layout.ts'
import type { Entry, SetRow, State } from '@forklift/core/model'

export const GLANCE_VERSION = 2
export const KINDS = ['lift', 'band', 'hold', 'cardio', 'carry'] as const
export const LOOKS = ['clean', 'detailed'] as const
export const SHOW_KEYS = ['heart', 'next', 'elapsed', 'effort', 'record', 'calories'] as const
export const BUTTON_KEYS = ['adjust', 'addRest', 'nextEx', 'pause'] as const
export type GlanceKind = (typeof KINDS)[number]
export type GlanceLook = (typeof LOOKS)[number]
export type ShowKey = (typeof SHOW_KEYS)[number]
export type ButtonKey = (typeof BUTTON_KEYS)[number]
/** One exercise type's own details (`d`) and buttons (`b`), from Customise. */
export interface KindPicks {
  d?: string[]
  b?: string[]
}
/** The widget's settings (S.liveWidget), always valid once read through normalizeGlance. */
export interface Glance {
  v: number
  look: GlanceLook
  show: Record<ShowKey, boolean>
  buttons: Record<ButtonKey, boolean>
  card: boolean
  kinds: Partial<Record<GlanceKind, KindPicks>>
}
type Maybe<T> = T | null | undefined
const isKind = (v: unknown): v is GlanceKind => (KINDS as readonly unknown[]).includes(v)

export const DEFAULTS: Readonly<Glance> = Object.freeze({
  v: GLANCE_VERSION,
  look: 'detailed',
  show: Object.freeze({
    heart: true,
    next: true,
    elapsed: false,
    effort: true,
    record: true,
    calories: false
  }),
  buttons: Object.freeze({ adjust: false, addRest: true, nextEx: true, pause: false }),
  card: false,
  kinds: Object.freeze({})
})

// What "Customise" offers per kind: the details (keys of lib/live-tiles.ts setValues) and the
// buttons a set of that kind can use. Log set is always there and is not a choice.
export const KIND_DETAILS: Record<GlanceKind, string[]> = {
  lift: ['effort', 'record', 'partner', 'equip', 'notes'],
  band: ['effort', 'record', 'partner', 'notes'],
  hold: ['partner', 'equip', 'notes'],
  cardio: ['partner', 'notes'],
  carry: ['partner', 'equip', 'notes']
}
export const KIND_BUTTONS: Record<GlanceKind, string[]> = {
  lift: ['wDown', 'wUp', 'rDown', 'rUp', 'effort', 'next', 'warm', 'addSet', 'pause'],
  band: ['rDown', 'rUp', 'effort', 'next', 'addSet', 'pause'],
  hold: ['next', 'addSet', 'pause'],
  cardio: ['next', 'pause'],
  carry: ['wDown', 'wUp', 'next', 'addSet', 'pause']
}
// The order buttons are kept in when a surface has less room than the list: Log set first, then
// a − + pair together, then the rest.
const PRIORITY = [
  'log',
  'wDown',
  'wUp',
  'rDown',
  'rUp',
  'effort',
  'restAdd',
  'restSkip',
  'next',
  'pause',
  'warm',
  'addSet',
  'finish'
]
export const byPriority = (list: readonly string[]): string[] =>
  [...new Set(list)].sort((a, b) => PRIORITY.indexOf(a) - PRIORITY.indexOf(b))
// A notification has room for three actions.
const BUTTON_ROOM = 3

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d)
const strings = (v: unknown[]): string[] => v.filter((y): y is string => typeof y === 'string')

function cleanKinds(raw: unknown): Glance['kinds'] {
  const out: Glance['kinds'] = {}
  if (!isObj(raw)) return out
  for (const k of KINDS) {
    const x = raw[k]
    if (!isObj(x)) continue
    const d = Array.isArray(x.d) ? [...new Set(strings(x.d).filter(y => KIND_DETAILS[k].includes(y)))] : null
    const b = Array.isArray(x.b) ? [...new Set(strings(x.b).filter(y => KIND_BUTTONS[k].includes(y)))] : null
    if (d || b) out[k] = { ...(d ? { d } : {}), ...(b ? { b } : {}) }
  }
  return out
}

/** A valid v2 setting from whatever is stored (null or junk: the defaults). */
export function normalizeGlance(raw: unknown): Glance {
  const src = isObj(raw) ? raw : {}
  const show = isObj(src.show) ? src.show : {}
  const buttons = isObj(src.buttons) ? src.buttons : {}
  return {
    v: GLANCE_VERSION,
    look: src.look === 'clean' || src.look === 'detailed' ? src.look : DEFAULTS.look,
    show: Object.fromEntries(SHOW_KEYS.map(k => [k, bool(show[k], DEFAULTS.show[k])])) as Glance['show'],
    buttons: Object.fromEntries(BUTTON_KEYS.map(k => [k, bool(buttons[k], DEFAULTS.buttons[k])])) as Glance['buttons'],
    card: bool(src.card, DEFAULTS.card),
    kinds: cleanKinds(src.kinds)
  }
}

// The tiles and the buttons a v1 layout put on any surface.
function usedOn(L: ReturnType<typeof normalizeLayout>): { tiles: Set<string>; acts: Set<string> } {
  const tiles = new Set<string>(),
    acts = new Set<string>()
  for (const sf of ['lock', 'island', 'compact', 'android', 'widget', 'app'] as const) {
    for (const x of L[sf]?.t || []) tiles.add(x.k)
    for (const a of L[sf]?.a || []) acts.add(a)
  }
  return { tiles, acts }
}
// What each v1 tile or button becomes in the glance.
const SHOW_FROM_TILES: [string[], ShowKey][] = [
  [['hr', 'hrZone'], 'heart'],
  [['next'], 'next'],
  [['elapsed'], 'elapsed'],
  [['effort'], 'effort'],
  [['pr'], 'record'],
  [['kcal'], 'calories']
]
const BUTTON_FROM_ACTS: [string[], ButtonKey][] = [
  [['wDown', 'wUp', 'rDown', 'rUp', 'effort'], 'adjust'],
  [['restAdd'], 'addRest'],
  [['next'], 'nextEx'],
  [['pause'], 'pause']
]

/**
 * The v1 builder's layout as v2 choices. A layout left at its default (or never touched) is the v2
 * default. Otherwise every tile and button the person added that still means something switches
 * its v2 choice on; nothing they had is switched off. The presets map to their spirit: Minimal is
 * the clean look, Everything turns everything on.
 */
export function migrateV1(raw: unknown): Glance {
  if (raw == null) return normalizeGlance(null)
  const L = normalizeLayout(raw)
  if (presetMatches(L, 'default')) return normalizeGlance(null)
  const out = normalizeGlance(null)
  const { tiles, acts } = usedOn(L)
  for (const [ks, key] of SHOW_FROM_TILES) if (ks.some(k => tiles.has(k))) out.show[key] = true
  for (const [ks, key] of BUTTON_FROM_ACTS) if (ks.some(a => acts.has(a))) out.buttons[key] = true
  if (L.app.t.length || L.app.a?.length) out.card = true
  if (presetMatches(L, 'minimal')) out.look = 'clean'
  if (presetMatches(L, 'everything')) {
    out.look = 'detailed'
    for (const k of SHOW_KEYS) out.show[k] = true
    for (const k of BUTTON_KEYS) out.buttons[k] = true
  }
  return out
}

/** The profile's setting, always valid: v2 when there is one, else the v1 layout migrated. */
export function glanceOf(S: Maybe<Partial<State>>): Glance {
  if (S && isObj(S.liveWidget)) return normalizeGlance(S.liveWidget)
  return migrateV1(S ? S.liveLayout : null)
}

/** Whether `G` is the default (Settings shows "Reset" only when it is not). */
export const isDefaultGlance = (G: unknown): boolean =>
  JSON.stringify(normalizeGlance(G)) === JSON.stringify(normalizeGlance(null))

/* ---------- what a set is ---------- */

/** The kind of set `s` of entry `e`: lift, band, hold, cardio or carry. */
export function kindOf(e: Maybe<Partial<Entry>>, s: Maybe<SetRow>): GlanceKind {
  const cfg = { ...e?.target, id: e?.id }
  let mode: string = 'reps'
  try {
    mode = modeOf(cfg)
  } catch {
    mode = 'reps'
  }
  if (mode === 'time') return 'hold'
  if (mode === 'cardio') return 'cardio'
  if (mode === 'distance') return 'carry'
  if (setBandsOf(s).length && !(Number(s?.w) > 0)) return 'band'
  return 'lift'
}

/** A set whose big line is just weight × reps, so − and + on a surface can rewrite it in place. */
export function plainLift(e: Maybe<Partial<Entry>>, s: Maybe<SetRow>): boolean {
  if (!s || isSideSet(s) || setBandsOf(s).length) return false
  if (dropsOf(s).length || clustersOf(s).length) return false
  return kindOf(e, s) === 'lift'
}

/** The details a set of `kind` shows, in order: Customise's choice, or the defaults from `show`. */
export function detailsFor(G: Glance, kind: string): string[] {
  const own = isKind(kind) ? G.kinds[kind]?.d : undefined
  if (own) return own
  const out: string[] = []
  if (G.show.effort && (kind === 'lift' || kind === 'band')) out.push('effort')
  out.push('partner')
  if (G.show.record && (kind === 'lift' || kind === 'band')) out.push('record')
  return out
}

/**
 * The buttons while a set of `kind` is up next (no clock running), Log set included, by priority.
 * `bw` the exercise carries no load of its own: − + change the reps then.
 */
export function workButtons(G: Glance, kind: string, { bw = false }: { bw?: boolean } = {}): string[] {
  const own = isKind(kind) ? G.kinds[kind]?.b : undefined
  let list: string[]
  if (own) list = own
  else {
    list = []
    // "Weight and reps": both for a loaded lift (until 1.4.5 TestFlight 67 only the weight, so the
    // reps of a barbell set could not be changed anywhere), the reps for a body-weight one, and
    // the effort button beside them when effort is shown (one tap steps RIR or RPE along).
    if (G.buttons.adjust) {
      if (kind === 'lift') list.push(...(bw ? ['rDown', 'rUp'] : ['wDown', 'wUp', 'rDown', 'rUp']))
      else if (kind === 'band') list.push('rDown', 'rUp')
      else if (kind === 'carry') list.push('wDown', 'wUp')
      if (G.show.effort && (kind === 'lift' || kind === 'band')) list.push('effort')
    }
    if (G.buttons.nextEx) list.push('next')
    if (G.buttons.pause) list.push('pause')
  }
  return byPriority(['log', ...list])
}

/** The buttons while a rest runs: +15 s when wanted, Skip rest, and Log set (the rest may outlast you). */
export const restButtons = (G: Glance): string[] =>
  byPriority(['log', 'restSkip', ...(G.buttons.addRest ? ['restAdd'] : [])])

/** The session details in order (heart rate, its zone in the detailed look, calories). */
export function sessionDetails(G: Glance): string[] {
  const out: string[] = []
  if (G.show.heart) out.push('hr')
  if (G.show.heart && G.look === 'detailed') out.push('hrZone')
  if (G.show.calories) out.push('kcal')
  return out
}

/** How many details fit beside the set: the clean look keeps to two, the detailed one to four. */
export const detailRoom = (G: Glance): number => (G.look === 'clean' ? 2 : 4)

/** Whether entry `e` takes added weight rather than carrying a load of its own. */
export const bodyweightOf = (e: Maybe<Partial<Entry>>): boolean => {
  try {
    return isBw({ ...e?.target, id: e?.id })
  } catch {
    return false
  }
}

/* ---------- what is happening ---------- */

/**
 * The moment: 'done' (nothing left), 'hold' (a hold or its count-in counting), 'switch' (a rest
 * before a different exercise), 'rest', or 'work'. `fresh` the set up next is the first of its exercise.
 */
export type GlancePhase = 'work' | 'hold' | 'rest' | 'switch' | 'done'
export function phaseOf({
  cur,
  resting = false,
  holding = false,
  fresh = false
}: {
  cur: unknown
  resting?: boolean
  holding?: boolean
  fresh?: boolean
}): GlancePhase {
  if (!cur) return 'done'
  if (holding) return 'hold'
  if (resting) return fresh ? 'switch' : 'rest'
  return 'work'
}

/* ---------- what a surface draws ---------- */

const FIELD: Partial<Record<string, 'w' | 'r' | 'e'>> = { wDown: 'w', wUp: 'w', rDown: 'r', rUp: 'r', effort: 'e' }

/** A text value of the payload: a weight, reps, a record line. */
type Txt = string | number
/** The set in the activity's payload (lib/live-activity.ts), as far as the views read it. */
export interface GlanceSet {
  exName?: string
  setLine?: string
  /** Its own big line, short line and target, when it is not weight × reps. */
  bg?: string
  sh?: string
  target?: string
  /** A set whose kind draws no weight × reps line. */
  kd?: unknown
  /** The first set of the next exercise (rest reads as a switch). */
  fr?: unknown
  /** Its values by tile key (weight, reps, pr, effort…) and the details it shows. */
  tv?: Partial<Record<string, Txt>>
  ck?: string[]
  b?: string[]
  /** What − and + step through, per field: the values and where the set is. */
  adj?: Partial<Record<'w' | 'r' | 'e', { t?: Txt[]; i: number }>>
  unit?: number | string
  entryIdx?: number
}
/** The activity's attributes and state, as glanceView reads them. */
export interface GlanceAttributes {
  start?: number | null
  labels?: Partial<Record<string, string>>
}
export interface GlanceState {
  g?: { el?: unknown; lk?: string; nx?: boolean; rb?: string[]; sx?: string[] }
  tl?: Partial<Record<string, string>>
  cur?: GlanceSet | null
  restLeft?: number | null
  holdLeft?: number | null
  restEndsAt?: number | null
  holdEndsAt?: number | null
  holdKind?: string | null
  paused?: boolean
  auto?: boolean
  total?: number
  done?: number
  name?: string
  tv?: Partial<Record<string, Txt>>
  unitStarts?: { unit?: number | string; entryIdx?: number }[]
}
/** A clock of the view. */
export interface GlanceClock {
  kind: 'rest' | 'hold' | 'countin' | 'elapsed'
  endsAt?: number | null
  left?: number | null
  start?: number
}
export interface GlanceChip {
  k: string
  t: Txt
}
/** The notification, or the app itself, which has room for every button. */
export type GlanceSurface = 'android' | 'app'
/** What a surface draws. */
export interface GlanceView {
  phase: GlancePhase
  clock: GlanceClock | null
  since: number | null
  heading: string
  title: string
  next?: string
  sub: string
  big: string
  chips: GlanceChip[]
  progress: number | null
  buttons: string[]
  paused: boolean
}

/** The set's big line: weight × reps for a plain lift (rewritten in place by − and +), else its own. */
export function bigOf(set: Maybe<GlanceSet>): string {
  if (!set) return ''
  const tv = set.tv || {}
  if (!set.kd && !set.bg && tv.weight && tv.reps) return `${tv.weight} × ${tv.reps}`
  return set.bg || set.target || ''
}

/**
 * What a surface draws from the activity's state (the very payload lib/live-activity.ts sends),
 * the same rules the Java card follows, so the preview in Settings is the real thing:
 *
 *   phase    work | hold | rest | switch | done
 *   clock    { kind: 'rest' | 'hold' | 'countin' | 'elapsed', endsAt?, left?, start? } or null
 *   heading  the word over the clock or over what comes next ("Rest", "Up next", "Next exercise")
 *   title, sub, big, chips [{ k, t }], progress (0..1 or null), buttons
 */
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
interface ViewCtx {
  st: GlanceState
  L: NonNullable<GlanceAttributes['labels']>
  g: NonNullable<GlanceState['g']>
  tl: NonNullable<GlanceState['tl']>
  cur: NonNullable<GlanceState['cur']>
  since: number | null
  restLeft: number | null
  holdLeft: number | null
  resting: boolean
  phase: string
}

// The set's chips, then the session's: as many as the look has room for.
function chipsOf(set: GlanceSet, c: Pick<ViewCtx, 'st' | 'g'>): GlanceChip[] {
  const list: GlanceChip[] = []
  for (const k of set?.ck || []) {
    const v = set.tv?.[k]
    if (v) list.push({ k, t: v })
  }
  for (const k of c.g.sx || []) {
    const v = c.st.tv?.[k]
    if (v) list.push({ k, t: v })
  }
  return list.slice(0, c.g.lk === 'clean' ? 2 : 4)
}

// Every set done (or none to show): the workout's name, and Finish.
function doneView(
  out: GlanceView,
  st: GlanceState,
  L: ViewCtx['L'],
  g: ViewCtx['g'],
  since: number | null,
  open: boolean
): GlanceView {
  out.title = open ? L.openApp || '' : L.allDone || ''
  out.sub = st.name || ''
  if (since != null) out.clock = { kind: 'elapsed', start: since }
  out.buttons = g.lk ? ['finish'] : []
  return out
}

// A hold (or its count-in) running: its clock over the set.
function holdView(out: GlanceView, { st, L, cur, holdLeft, since }: ViewCtx): GlanceView {
  out.clock = { kind: st.holdKind === 'countin' ? 'countin' : 'hold', endsAt: st.holdEndsAt ?? null, left: holdLeft }
  out.heading = st.holdKind === 'countin' ? L.getReady || '' : L.hold || ''
  out.title = cur.exName as string
  out.sub = cur.setLine as string
  out.big = bigOf(cur)
  out.buttons = [...(st.auto ? ['stopAuto'] : []), 'log']
  // The time since the start under the hold's clock, as during a rest.
  if (since != null) out.since = since
  return out
}

// A rest (or a side switch): its clock, and the set that follows unless that is switched off.
function restView(out: GlanceView, c: ViewCtx): void {
  const { st, L, g, tl, cur, phase } = c
  out.clock = { kind: 'rest', endsAt: st.restEndsAt ?? null, left: c.restLeft }
  out.heading = L.rest || ''
  if (g.nx !== false) {
    out.next = phase === 'switch' ? tl.nextEx || L.nextExercise || '' : L.next || ''
    out.title = cur.exName as string
    out.sub = cur.setLine as string
    out.big = bigOf(cur)
  } else {
    out.title = st.name || ''
    out.sub = ''
  }
  out.chips = chipsOf({ tv: {}, ck: [] }, c)
  // "Time since start" counts on through a rest, under the rest's clock (it showed in no moment
  // but a set before, so switching it on while previewing a rest changed nothing).
  if (c.since != null) out.since = c.since
  out.buttons = (g.rb || ['restSkip', 'log']).filter(k => k !== 'restAdd' || c.resting)
}

// A set to do: its target and chips, and the time since the start.
function setView(out: GlanceView, c: ViewCtx): void {
  const { cur } = c
  out.title = cur.exName as string
  out.sub = cur.setLine as string
  out.big = bigOf(cur)
  out.chips = chipsOf(cur, c)
  if (c.since != null) out.clock = { kind: 'elapsed', start: c.since }
  out.buttons = cur.b || ['log']
}

export function glanceView(
  attributes: Maybe<GlanceAttributes>,
  state: Maybe<GlanceState>,
  surface: GlanceSurface = 'android',
  now: number = Date.now()
): GlanceView {
  const a = attributes || {}
  const st = state || {}
  const L = a.labels || {}
  const g = st.g || {}
  const tl = st.tl || {}
  const cur = st.cur || null
  const { restLeft, holdLeft, resting, phase } = momentOf(st, cur, now)
  const out: GlanceView = {
    phase,
    clock: null,
    since: null,
    heading: '',
    title: '',
    sub: '',
    big: '',
    chips: [],
    progress: null,
    buttons: [],
    paused: !!st.paused
  }
  const since = g.el && finite(a.start) && a.start > 0 ? a.start : null
  const { done, total } = countsOf(st)
  if (g.lk === 'detailed') out.progress = total ? done / total : 0
  if (phase === 'done' || !cur) return doneView(out, st, L, g, since, done < total)
  const c: ViewCtx = { st, L, g, tl, cur, since, restLeft, holdLeft, resting, phase }
  if (phase === 'hold') return holdView(out, c)
  if (phase === 'rest' || phase === 'switch') restView(out, c)
  else setView(out, c)
  out.buttons = byPriority(usable(out.buttons, st, cur)).slice(0, surface === 'android' ? BUTTON_ROOM : undefined)
  return out
}

// What the clocks say now: the rest's and the hold's time left when paused, and the phase.
function momentOf(st: GlanceState, cur: GlanceState['cur'] | null, now: number) {
  const restLeft = finite(st.restLeft) ? st.restLeft : null
  const holdLeft = finite(st.holdLeft) ? st.holdLeft : null
  const resting = restLeft != null || (finite(st.restEndsAt) && st.restEndsAt > now)
  const holding = holdLeft != null || (finite(st.holdEndsAt) && st.holdEndsAt > now)
  return { restLeft, holdLeft, resting, phase: phaseOf({ cur, resting, holding, fresh: !!cur?.fr }) }
}

const countsOf = (st: GlanceState): { done: number; total: number } => {
  const total = Math.max(0, Number(st.total) || 0)
  return { total, done: Math.min(total, Math.max(0, Number(st.done) || 0)) }
}

// The buttons that can do something: Next exercise when another one is open, − + when the set
// has a list to step through.
function usable(buttons: string[], st: GlanceState, cur: NonNullable<GlanceState['cur']>): string[] {
  const nextOpen = (st.unitStarts || []).some(x => (x.unit ?? x.entryIdx) !== (cur.unit ?? cur.entryIdx))
  return buttons.filter(k => {
    if (k === 'next') return nextOpen
    const f = FIELD[k]
    if (f) return !!cur.adj?.[f]
    return true
  })
}
