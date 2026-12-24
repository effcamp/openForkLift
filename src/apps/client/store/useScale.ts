// The scale as the screens see it: the switch, which scale is yours, what the plugin is doing, and the
// weigh-in on the screen (components/ScaleCard.tsx, views/ScaleSettings.tsx).
//
// A weigh-in close to the last one is saved at once and can be taken back. One that is far off, or the very
// first, waits for an answer: nothing of it is saved before. How it gets into the log is lib/scale-saves.ts.
//
// With the switch off nothing is asked of the phone: the plugin is not called, but for Settings and the round of
// measurements, which ask whether this phone can do it at all (refresh).
import { create } from 'zustand'
import { lastWeighIn, whoseWeight, type ScalePerson } from '@forklift/core/scale'
import { isDeleted, KG_MIN, scaleValues, type Taken } from '@forklift/core/scale-log'
import { SAME_MS, sameWeighIn } from '@forklift/core/weigh-ins'
import type { WeightUnit } from '@forklift/core/model'
import {
  readScaleFile,
  saveScaleFile,
  scalePlugin,
  type Scale,
  type ScalePlugin,
  type ScaleReading,
  type ScaleState
} from '../lib/scale.ts'
import { saveWeighIn, theLog, undoWeighIns } from '../lib/scale-saves.ts'

/** What became of a weigh-in. `left`: not saved, because somebody said so. `light`: too light for a person, so nothing is asked. */
export type Fate = 'asked' | 'saved' | 'left' | 'failed' | 'light'
/** A finished weigh-in. `mine` false: only the weight is there, the rest is worked out for another body. */
export interface ShownReading extends ScaleReading {
  mine: boolean
  at: number
  fate: Fate
  /** The weigh-in it was held against, in kg; null when there was none. */
  before: { d: string; kg: number } | null
}
export type ScaleCardState =
  { is: 'counting'; kg: number } | { is: 'lost' } | { is: 'reading'; reading: ShownReading } | null

/** What the app says about its owner and the moment (components/ScaleCard.tsx). */
export interface ScaleContext {
  /** A workout, the tour or a round with the tape runs, or the app has not started yet: the scale is left alone. */
  paused: boolean
  person: ScalePerson | null
  /** The signed-in account. */
  user: string | null
}

interface ScaleStore extends Omit<ScaleState, 'supported'> {
  /** Null until the phone was asked. */
  supported: boolean | null
  on: boolean
  scale: Scale | null
  /** The unit on the scale's own display. The app shows its own, S.unit. */
  display: WeightUnit
  /** What the search came across so far. */
  found: Scale[]
  /** A search ended by itself. */
  searched: boolean
  card: ScaleCardState
  last: ShownReading | null
}

export const useScale = create<ScaleStore>()(() => ({
  supported: null,
  permission: 'ask',
  bluetooth: true,
  where: 'off',
  on: false,
  scale: null,
  display: 'kg',
  found: [],
  searched: false,
  card: null,
  last: null
}))
const { setState: set, getState: get } = useScale

/** How long the card stays: with nothing more coming, after the scale went away, and with the result. */
export const COUNTING_MS = 20_000
export const LOST_MS = 6_000
export const READING_MS = 30_000
/** A question stays longer: the phone may lie on the floor. */
export const ASKED_MS = 120_000

/** What a weight may still move between two results of one weigh-in (QnScale.java has the same). */
const LATE_KG = 0.5

let context: ScaleContext = { paused: true, person: null, user: null }
let hooked = false
/** The card was put away: this weigh-in stays away, the next one may show. */
let putAway = false
/** The last thing heard was a finished weigh-in, so more counting is somebody else. */
let finished = false
let hide: ReturnType<typeof setTimeout> | undefined
/** All of the last weigh-in, whoever's it is, and what it changed in the log so far. */
let whole: ScaleReading | null = null
let taken: Taken[] = []

function show(card: ScaleCardState, ms = 0): void {
  clearTimeout(hide)
  set({ card })
  if (card) hide = setTimeout(() => set({ card: null }), ms)
}

/** A tap on the card. A question that goes away unanswered is no yes. */
export function dismissScaleCard(): void {
  putAway = true
  show(null)
}

/* ---- one weigh-in ---- */

const drop = () => {
  whole = null
  taken = []
  set({ last: null })
}

/** What everybody may see of it: the rest only once it is known to be yours. */
function shown(r: ScaleReading, at: number, fate: Fate, mine: boolean, before: ShownReading['before']): ShownReading {
  return { ...(mine ? r : { kg: r.kg, ohm: 0 }), mine, at, fate, before }
}
function put(last: ShownReading, card = true): void {
  set({ last })
  if (card) show({ is: 'reading', reading: last }, last.fate === 'asked' ? ASKED_MS : READING_MS)
}

/** Into the log, or on top of what this weigh-in put there already. */
function save(r: ScaleReading, at: number, again = false): Fate {
  const { did, saved } = saveWeighIn({ t: at, kg: r.kg, src: 'scale', values: scaleValues(r) }, again)
  if (!did) return 'failed'
  if (did.removed || did.refused) return 'left'
  taken.push(did)
  void onDisk(saved, at)
  return 'saved'
}
/** It is in the log at once, but what does not reach the disk is only in memory: "Try again" saves that. */
async function onDisk(saved: Promise<boolean>, at: number): Promise<void> {
  if (await saved) return
  const { last, card } = get()
  if (last?.at === at && last.fate === 'saved') put({ ...last, fate: 'failed' }, card !== null)
}

function heardReading(r: ScaleReading): void {
  const was = get().last
  const at = Date.now()
  // The same weigh-in, with the resistance that came late: nobody stepped on in between, or it is saved
  // already (or should be, and there was no room) and somebody stood on it once more. After a "No" the next one asks again.
  const late = was && finished && at - was.at <= SAME_MS && Math.abs(was.kg - r.kg) <= LATE_KG
  const wasIn = was?.fate === 'saved' || was?.fate === 'failed'
  if (was && whole && (late || (wasIn && sameWeighIn({ t: was.at, kg: was.kg }, { t: at, kg: r.kg })))) {
    // Unless it was deleted from the log since.
    const isGone = was.fate !== 'left' && isDeleted(theLog(), { t: was.at, kg: was.kg })
    if (late || !isGone) {
      const fate = isGone ? 'left' : wasIn ? save(r, was.at) : was.fate
      finished = true
      whole = r
      put(shown(r, was.at, fate, was.mine, was.before), !putAway)
      return
    }
  }
  finished = true
  whole = r
  taken = []
  const { bodyweight, unit } = theLog()
  if (r.kg < KG_MIN) {
    put(shown(r, at, 'light', false, null))
    return
  }
  const whose = whoseWeight(r.kg, bodyweight, unit)
  const before = lastWeighIn(bodyweight, unit)
  // Something is written, or a question is open: that shows, also when the counting was put away.
  putAway = false
  // Whoever takes one back and steps on again wants that one.
  if (whose === 'own') put(shown(r, at, save(r, at, true), true, before))
  else put(shown(r, at, 'asked', false, before))
}

/** "Yes, it is me", or after all: saves the last weigh-in. */
export function keepReading(): void {
  const { last } = get()
  if (!last || !whole || last.fate === 'saved' || last.fate === 'light') return
  put(shown(whole, last.at, save(whole, last.at, true), true, last.before), get().card !== null)
}
/** "No": nothing is saved. Or Undo: what was saved is taken back. */
export function leaveReading(): void {
  const { last } = get()
  if (!last || !whole || last.fate === 'left' || last.fate === 'light') return
  // As deleted, so that no copy of it comes through the health hub. Of a "No" nothing is noted: it may be anybody's.
  if (taken.length) void undoWeighIns(taken, Date.now())
  taken = []
  put(shown(whole, last.at, 'left', false, last.before), get().card !== null)
}

/* ---- the plugin ---- */

const only = ({ supported, permission, bluetooth, where }: ScaleState): ScaleState => ({
  supported,
  permission,
  bluetooth,
  where
})

async function call(work: (p: ScalePlugin) => Promise<ScaleState>): Promise<void> {
  try {
    const h = await scalePlugin()
    if (!h) {
      set({ supported: false })
      return
    }
    if (!hooked) {
      hooked = true
      hook(h.p)
    }
    set(only(await work(h.p)))
  } catch {
    /* an older app, or a scale it does not know: the page shows what it last heard */
  }
}

function hook(p: ScalePlugin): void {
  // Nothing of a weigh-in is taken while the scale is to be left alone: it may have been on its way.
  const heard = () => get().on && !context.paused
  void p.addListener('state', s => {
    set(only(s))
    // The app left the screen in the middle of it: no word about that when it is back.
    if (s.where === 'away' && get().card?.is !== 'reading') show(null)
  })
  void p.addListener('found', f => {
    if (get().found.every(o => o.address !== f.address)) set({ found: [...get().found, f] })
  })
  void p.addListener('searchOver', () => set({ searched: true }))
  void p.addListener('counting', ({ kg }) => {
    if (!heard()) return
    if (finished) putAway = finished = false
    if (!putAway) show({ is: 'counting', kg }, COUNTING_MS)
  })
  void p.addListener('reading', r => {
    if (heard()) heardReading(r)
  })
  void p.addListener('gone', () => {
    putAway = finished = false
    if (get().card?.is === 'counting') show({ is: 'lost' }, LOST_MS)
  })
}

/** Whether this phone can do it, and what is in the way. Asks the person nothing. */
export const refreshScale = (): Promise<void> => call(p => p.state({ on: get().on }))

/** Listens, or stops: whatever the switch, the scale and the moment say. */
function follow(): Promise<void> {
  const { on, scale, display } = get()
  if (on && scale && !context.paused)
    return call(p =>
      p.listen({
        address: scale.address,
        kind: scale.kind,
        display,
        ...(context.person ? { person: context.person } : {})
      })
    )
  // On, it is told to stop even at the start: the page may be a new one over a plugin that still listens.
  if (!hooked && !on) return Promise.resolve()
  show(null)
  return call(p => p.stop({ on }))
}

/* ---- what the app calls ---- */

let loaded: Promise<void> | null = null
async function load(): Promise<void> {
  const f = await readScaleFile()
  set(f)
  if (f.on) await follow()
}
/** The switch and the scale of this phone, read once at the start. */
export const loadScale = (): Promise<void> => (loaded ??= load())

/** The owner or the moment changed. */
export function setScaleContext(next: ScaleContext): void {
  const was = context
  context = next
  // Another account: what is still here of the one before is not theirs to see.
  if (was.user !== next.user) {
    show(null)
    drop()
    if (was.user && hooked)
      void scalePlugin()
        .then(h => h?.p.clear())
        .catch(() => {})
  }
  const same =
    was.paused === next.paused &&
    was.person?.male === next.person?.male &&
    was.person?.age === next.person?.age &&
    was.person?.heightCm === next.person?.heightCm
  if (!same && !(was.paused && next.paused) && get().on) void follow()
}

const keep = (): Promise<boolean> => saveScaleFile({ on: get().on, scale: get().scale, display: get().display })

/** The switch. On asks for "nearby devices"; the page then looks for a scale (views/ScaleSettings.tsx). */
export async function turnScale(on: boolean): Promise<void> {
  set({ on, found: [], searched: false })
  if (!on) drop()
  await keep()
  if (!on) return follow()
  await call(p => p.allow())
  // Without a scale the page may be searching by now, which this would end.
  if (get().scale) await follow()
}

/** The one button that helps, when the phone does not let us. */
export async function allowScale(): Promise<void> {
  await call(p => p.allow())
  if (get().scale) await follow()
}
export const enableBluetooth = (): Promise<void> => call(p => p.enableBluetooth())

/** Looks for a scale for a minute, unless something is in the way. */
export async function searchScale(): Promise<void> {
  const s = get()
  if (!s.on || context.paused || s.permission !== 'granted' || !s.bluetooth) return
  set({ found: [], searched: false })
  await call(p => p.find())
}
/** The page with the search was left. */
export async function endSearch(): Promise<void> {
  if (get().on && !get().scale) await follow()
}

export async function chooseScale(scale: Scale): Promise<void> {
  set({ scale: { address: scale.address, name: scale.name, kind: scale.kind }, found: [], searched: false })
  await keep()
  await follow()
}
/** The unit on the scale's own display: it is told with the next connection. */
export async function setScaleDisplay(display: WeightUnit): Promise<void> {
  set({ display })
  await keep()
  await follow()
}
export async function forgetScale(): Promise<void> {
  // Let go first: without a scale the page searches at once, and a stop after that would end the search.
  show(null)
  await call(p => p.stop({ on: true }))
  drop()
  set({ scale: null, found: [], searched: false })
  await keep()
}

/** What happened on the last connection, for "Copy details". Null when there was none. */
export async function scaleDetails(): Promise<string | null> {
  const h = await scalePlugin()
  if (!h) return null
  return detailsText(await h.p.details())
}
export const detailsText = ({ text, phone }: { text: string; phone: string }): string | null =>
  text ? `ForkLift ${__APP_VERSION__}, ${phone}\n${text}` : null

/** For the tests. */
export function _resetScale(): void {
  clearTimeout(hide)
  context = { paused: true, person: null, user: null }
  hooked = putAway = finished = false
  loaded = whole = null
  taken = []
  set({ ...useScale.getInitialState() }, true)
}
