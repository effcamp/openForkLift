// The scale over Bluetooth (ScalePlugin.java), the page's side: the native plugin, which scale is
// yours and the unit it shows itself. The Android app only. The measuring tape goes through the same plugin.
//
// The scale and its settings are this phone's own and never in S, which syncs: another phone has another
// Bluetooth. The file stays out of Android's backups too (backup_rules.xml). What the scale measured
// goes into the log (lib/scale-saves.ts), and that syncs.
import * as z from 'zod/mini'
import type { ScalePerson } from '@forklift/core/scale'
import type { TapePress } from '@forklift/core/tape'
import type { WeightUnit } from '@forklift/core/model'
import { readJsonFile, saveJsonFile } from './mobile.ts'
import { platformNow } from './platform-now.ts'

export const SCALE_FILE = 'forklift-scale.json'

const mineShape = z.object({ address: z.string(), name: z.string(), kind: z.string() })
/** A scale: its address, the name it gives itself, and which driver reads it (ScaleDrivers.java). */
export type Scale = z.infer<typeof mineShape>
const fileShape = z.object({
  on: z.boolean(),
  scale: z.nullable(mineShape),
  /** The unit on the scale's own display, whatever the app's is. A file from before it has none: kg. */
  display: z._default(z.enum(['kg', 'lb']), 'kg')
})
export type ScaleFile = z.infer<typeof fileShape>

export async function readScaleFile(): Promise<ScaleFile> {
  const f = fileShape.safeParse(await readJsonFile(SCALE_FILE))
  return f.success ? f.data : { on: false, scale: null, display: 'kg' }
}
export const saveScaleFile = (f: ScaleFile): Promise<boolean> => saveJsonFile(SCALE_FILE, f)

/** Where the plugin is: ScaleSession.java where(). */
export type ScaleWhere =
  'off' | 'blocked' | 'bluetooth' | 'away' | 'searching' | 'listening' | 'waiting' | 'connecting' | 'connected'
export interface ScaleState {
  /** This phone can do it: Android 12 or later, with Bluetooth. */
  supported: boolean
  /** "blocked": Android does not show the question any more, only its settings help. */
  permission: 'granted' | 'ask' | 'blocked'
  bluetooth: boolean
  where: ScaleWhere
}
/** What follows from a weigh-in, as openScale works it out (ScaleReading.java). A value that is not known is not there. */
export interface ScaleBody {
  /** % of the weight. */
  fat?: number
  water?: number
  muscle?: number
  /** kg. */
  bone?: number
  lean?: number
  bmi?: number
  /** kcal a day at rest. */
  bmr?: number
}
export interface ScaleReading {
  kg: number
  /** The body's resistance; 0: not measured. */
  ohm: number
  body?: ScaleBody
}
/** What the measuring tape says (TapeSession.java), in the order it happened. */
export type TapeEvent = { round: number } & (
  | {
      is: 'state'
      where: 'blocked' | 'bluetooth' | 'away' | 'looking' | 'connecting' | 'connected'
      /** "other": it has the tape's name and is none. "unknown": it sends what nobody has written down. */
      trouble: '' | 'other' | 'unknown'
    }
  | { is: 'live'; cm: number; around: boolean }
  | ({ is: 'press' } & TapePress)
  /** It ended by itself: nothing new for five minutes, or the app was away. */
  | { is: 'over' }
)
export interface ScaleEvents {
  state: (s: ScaleState) => void
  found: (s: Scale) => void
  searchOver: () => void
  counting: (e: { kg: number }) => void
  reading: (r: ScaleReading) => void
  gone: () => void
  tape: (e: TapeEvent) => void
}
export interface ScalePlugin {
  /** `on`: the switch. With it the plugin also says when Bluetooth goes on or off. */
  state(o: { on: boolean }): Promise<ScaleState>
  allow(): Promise<ScaleState>
  enableBluetooth(): Promise<ScaleState>
  find(): Promise<ScaleState>
  /** `display`: the unit the scale is told to show itself. */
  listen(o: { address: string; kind: string; display: WeightUnit; person?: ScalePerson }): Promise<ScaleState>
  stop(o: { on: boolean }): Promise<ScaleState>
  /** Forgets what details() has. */
  clear(): Promise<void>
  details(): Promise<{ text: string; phone: string }>
  /** Looks for the measuring tape and stays with it (store/useTape.ts). `round`: comes back with each of its events. */
  tapeStart(o: { round: number }): Promise<void>
  tapeStop(): Promise<void>
  tapeDetails(): Promise<{ text: string; phone: string }>
  addListener<E extends keyof ScaleEvents>(event: E, on: ScaleEvents[E]): Promise<unknown>
}

// Registered once, kept inside an object: a Capacitor plugin proxy answers `then` with a native call
// that never settles, so a promise resolved with the bare proxy would hang (#42).
let pluginP: Promise<{ p: ScalePlugin } | null> | null = null
/** The plugin, or null off Android and in an app that does not have it yet. */
export function scalePlugin(): Promise<{ p: ScalePlugin } | null> {
  if (platformNow() !== 'android') return Promise.resolve(null)
  return (pluginP ??= (async () => {
    const { Capacitor, registerPlugin } = await import('@capacitor/core')
    return Capacitor.isPluginAvailable('Scale') ? { p: registerPlugin<ScalePlugin>('Scale') } : null
  })().catch(() => null))
}
