// The measuring tape with a button during a round (#552): on or off, what it shows now, and which press became a try.
// The Bluetooth side is TapeSession.java, the rules of a press are core's (tape.ts), and the round itself takes the
// value (views/MeasureRound.tsx) as if it was typed.
//
// Nothing of it is kept, on purpose: a round that is left, by any way, has no tape, and the scale is listened to again.
// While it is on the scale is paused (components/ScaleCard.tsx).
import { create } from 'zustand'
import { hasMoved, isZero, OFF_MS, whyNoValue, zeroedOut, type NoValue, type TapePress } from '@forklift/core/tape'
import { scalePlugin, type TapeEvent } from '../lib/scale.ts'
import { beep, unlock, vibrate } from '../lib/sound.ts'
import { allowScale, detailsText, refreshScale, useScale } from './useScale.ts'
import { useStore } from './useStore.ts'
import { useUI } from './useUI.ts'

type TapeState = Extract<TapeEvent, { is: 'state' }>
/** Why a press was not taken: the tape's own reasons, or what the round was doing: the spot has its value, a number is
    typed and not saved, or something is open over it. */
export type Refused = NoValue | 'measured' | 'typed' | 'covered'

interface TapeStore {
  on: boolean
  where: TapeState['where']
  trouble: TapeState['trouble']
  /** It was connected since it was switched on: a tape that is gone now is asleep. */
  seen: boolean
  /** It switched itself off. */
  ended: boolean
  /** It was on at least once since the app was opened, so there are details to copy. */
  used: boolean
  live: { cm: number; around: boolean } | null
  /** Where the last value came from, until the tape has moved from there. */
  taken: number | null
  /** It was set to zero while pulled out, so its numbers are wrong until that is done again, or somebody says otherwise. */
  offset: boolean
  /** The last press, when it became no value. */
  refused: { why: Refused; cm: number } | null
}
export const useTape = create<TapeStore>()(() => ({
  on: false,
  where: 'looking',
  trouble: '',
  seen: false,
  ended: false,
  used: false,
  live: null,
  taken: null,
  offset: false,
  refused: null
}))
const { setState: set, getState: get } = useTape

let round = 0
let hooked = false
/** When it was last connected; 0 while it is. */
let goneAt = 0
/** Its last length that was not zero, since it was set to zero, and when it left that. */
let before: number | null = null
let zeroAt = 0
/** The spot on the screen: takes the value, or says why not. */
let spot: ((cm: number) => Refused | null) | null = null

/** The spot on the screen gets the presses. The answer lets go of them. */
export function onTapePress(take: (cm: number) => Refused | null): () => void {
  spot = take
  // What the last spot did not take is not offered to this one.
  if (get().refused) set({ refused: null })
  return () => {
    if (spot === take) spot = null
  }
}

/** A value was saved some other way with the tape still there: its button must not give the same one again. */
export function tapeStays(): void {
  const { live } = get()
  if (live) set({ taken: live.cm })
}
/** The last value was taken back, so the same place may be measured again. */
export function tapeAgain(): void {
  set({ taken: null, refused: null })
}
/** What was not taken is over, the last value stays. */
export const tapeGoesOn = (): void => set({ refused: null })
/** Its numbers are right after all. */
export const tapeIsRight = (): void => set({ offset: false, refused: null })

function take(cm: number): void {
  const why = useUI.getState().sheets.length ? 'covered' : spot ? spot(cm) : 'covered'
  const { sound } = useStore.getState().S
  if (why) {
    set({ refused: { why, cm } })
    vibrate([60, 80, 60])
    return
  }
  set({ taken: cm, refused: null })
  // Nobody looks at the phone while pressing.
  beep(sound, 880, 0.12)
  vibrate(60)
}
/** The press that was not taken by itself, after all: a tap on the screen. */
export function takeRefused(): void {
  const { refused } = get()
  if (refused) take(refused.cm)
}

function pressed(p: TapePress): void {
  const why = whyNoValue(p, get())
  // Told again on a new connection, it says nothing of how the tape is now.
  if (why === 'zero' && p.sure) {
    // Zeroed wrongly it stays wrong when the button is pressed once more at 0: nobody can see whether it was let in.
    if (before != null) set({ offset: zeroedOut(before, Date.now() - zeroAt) })
    before = null
  }
  if (!why) {
    take(p.cm)
    return
  }
  set({ refused: { why, cm: p.cm } })
  vibrate([60, 80, 60])
}

function shows(cm: number, around: boolean): void {
  const { refused, taken, live } = get()
  if (!isZero(cm)) before = cm
  else if (!live || !isZero(live.cm)) zeroAt = Date.now()
  // What was wrong is over once the tape is somewhere else.
  const over = refused && (refused.why === 'straight' ? around : hasMoved(refused.cm, cm))
  set({
    live: { cm, around },
    ...(hasMoved(taken, cm) ? { taken: null } : {}),
    ...(over ? { refused: null } : {})
  })
}

function heard(e: TapeEvent): void {
  if (!get().on || e.round !== round) return
  switch (e.is) {
    case 'state':
      if (e.where !== 'connected') goneAt ||= Date.now()
      else {
        // Back at once, it was never off: the connection comes and goes by itself.
        if (goneAt && Date.now() - goneAt >= OFF_MS) set({ taken: null })
        goneAt = 0
      }
      set({
        where: e.where,
        trouble: e.trouble,
        ...(e.where === 'connected' ? { seen: true } : { live: null })
      })
      break
    case 'live':
      shows(e.cm, e.around)
      break
    case 'press':
      pressed(e)
      break
    case 'over':
      set({ on: false, ended: true, live: null, refused: null })
      break
    default:
  }
}

/** Looks for the tape, after Android's question about nearby devices where that is still to be answered. */
export async function startTape(): Promise<void> {
  if (get().on) return
  const mine = ++round
  before = null
  unlock(useStore.getState().S.sound)
  set({
    on: true,
    used: true,
    seen: false,
    ended: false,
    where: 'looking',
    trouble: '',
    live: null,
    taken: null,
    refused: null
  })
  try {
    const h = await scalePlugin()
    if (!h) throw new Error('no plugin')
    if (!hooked) {
      hooked = true
      void h.p.addListener('tape', heard)
    }
    await refreshScale()
    if (useScale.getState().permission !== 'granted') await allowScale()
    // Left again while Android asked.
    if (get().on && mine === round) await h.p.tapeStart({ round: mine })
  } catch {
    if (mine === round) set({ on: false, ended: true })
  }
}

/** Lets go of it: the scale may be listened to again. */
export function stopTape(): void {
  if (!get().on) {
    if (get().ended) set({ ended: false })
    return
  }
  round++
  set({ on: false, ended: false, live: null, refused: null })
  void scalePlugin()
    .then(h => h?.p.tapeStop())
    .catch(() => {})
}

/** All that was heard of the tape since the app was opened, for "Copy details". */
export async function tapeDetails(): Promise<string | null> {
  const h = await scalePlugin()
  return h ? detailsText(await h.p.tapeDetails()) : null
}

/** For the tests. */
export function _resetTape(): void {
  round = goneAt = zeroAt = 0
  before = null
  hooked = false
  spot = null
  set({ ...useTape.getInitialState() }, true)
}
