// The scale as the screens see it: the switch, which scale is yours, what the plugin is doing, and the
// weigh-in on the screen (components/ScaleCard.tsx, views/ScaleSettings.tsx).
//
// A try-out: a weigh-in stays in this store until the app closes. It is never saved, synced or sent.
//
// With the switch off nothing is asked of the phone: the plugin is not called, but for Settings, which
// asks whether this phone can do it at all (refresh).
import { create } from 'zustand'
import { ownWeight, type ScalePerson } from '@forklift/core/scale'
import type { Weighin, WeightUnit } from '@forklift/core/model'
import {
  readScaleFile,
  saveScaleFile,
  scalePlugin,
  type Scale,
  type ScalePlugin,
  type ScaleReading,
  type ScaleState
} from '../lib/scale.ts'

/** A finished weigh-in. `mine` false: somebody else, and then only the weight is there. */
export interface ShownReading extends ScaleReading {
  mine: boolean
  at: number
}
export type ScaleCardState =
  { is: 'counting'; kg: number } | { is: 'lost' } | { is: 'reading'; reading: ShownReading } | null

/** What the app says about its owner and the moment (components/ScaleCard.tsx). */
export interface ScaleContext {
  /** A workout runs, or the app has not started yet: the scale is left alone. */
  paused: boolean
  /** The unit the weigh-ins are in. */
  unit: WeightUnit
  person: ScalePerson | null
  weighIns: Weighin[] | undefined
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

let context: ScaleContext = { paused: true, unit: 'kg', person: null, weighIns: undefined, user: null }
let hooked = false
/** The card was put away: this weigh-in stays away, the next one may show. */
let putAway = false
/** The last thing heard was a finished weigh-in, so more counting is somebody else. */
let finished = false
let hide: ReturnType<typeof setTimeout> | undefined

function show(card: ScaleCardState, ms = 0): void {
  clearTimeout(hide)
  set({ card })
  if (card) hide = setTimeout(() => set({ card: null }), ms)
}

/** A tap on the card. */
export function dismissScaleCard(): void {
  putAway = true
  show(null)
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
    if (!heard()) return
    finished = true
    const mine = ownWeight(r.kg, context.weighIns, context.unit)
    const reading: ShownReading = mine ? { ...r, mine, at: Date.now() } : { kg: r.kg, ohm: 0, mine, at: Date.now() }
    set({ last: reading })
    if (!putAway) show({ is: 'reading', reading }, READING_MS)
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
  if (was.user && was.user !== next.user) {
    show(null)
    set({ last: null })
    if (hooked)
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
  set({ on, found: [], searched: false, ...(on ? {} : { last: null }) })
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
  set({ scale: null, last: null, found: [], searched: false })
  await keep()
}

/** What happened on the last connection, for "Copy details". Null when there was none. */
export async function scaleDetails(): Promise<string | null> {
  const h = await scalePlugin()
  if (!h) return null
  const { text, phone } = await h.p.details()
  return text ? `ForkLift ${__APP_VERSION__}, ${phone}\n${text}` : null
}

/** For the tests. */
export function _resetScale(): void {
  clearTimeout(hide)
  context = { paused: true, unit: 'kg', person: null, weighIns: undefined, user: null }
  hooked = putAway = finished = false
  loaded = null
  set({ ...useScale.getInitialState() }, true)
}
