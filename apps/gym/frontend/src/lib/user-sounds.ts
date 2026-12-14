/* Which built-in sound (lib/rest-sounds.ts) each timer slot plays (Settings → Sound).
 *
 *   S.restSound                    the end of a rest: a built-in id
 *   S.holdSound                    the end of a timed hold: the same, absent = as the rest
 *   S.restSoundByKind              { warmup, work, superset, exercise }: a built-in id for each kind
 *                                  of rest given one of its own (#165); the rest follow S.restSound
 *
 * Sounds of one's own (S.sounds, 'u:<id>') are cut. A profile that still names one plays the
 * built-in sound instead: every reader below only answers with a REST_SOUNDS id.
 */
import { restSoundOf, REST_SOUNDS } from './rest-sounds.ts'

export type SoundSlot = 'rest' | 'hold'
export const SLOTS: SoundSlot[] = ['rest', 'hold']
export const REST_KINDS: string[] = ['warmup', 'work', 'superset', 'exercise']

/** The settings these read and write: S.restSound, S.holdSound, S.classicChime, S.restSoundByKind. */
export interface SoundState {
  restSound?: unknown
  holdSound?: unknown
  classicChime?: unknown
  restSoundByKind?: unknown
}

/** What a slot is set to: a built-in id (a hold without its own follows the rest). */
export function slotChoice(S: SoundState | null | undefined, slot: string = 'rest'): string {
  const raw = slot === 'hold' ? S?.holdSound : S?.restSound
  if (slot === 'hold' && typeof raw === 'string' && Object.hasOwn(REST_SOUNDS, raw)) return raw
  if (slot === 'hold') return slotChoice(S, 'rest')
  return restSoundOf(S)
}

/** Sets a slot on a store draft: a built-in id. The rest keeps the old classic switch right. */
export function setSlot(s: SoundState, slot: string, value: string): void {
  if (slot === 'hold') {
    s.holdSound = value
    return
  }
  s.restSound = value
  s.classicChime = value === 'classic'
}

/** The sound a kind of rest was given: a built-in id, or null to follow the rest's. */
export function kindChoice(S: SoundState | null | undefined, kind: string): string | null {
  if (!REST_KINDS.includes(kind)) return null
  const map = S?.restSoundByKind
  const raw = map && typeof map === 'object' && !Array.isArray(map) ? (map as Record<string, unknown>)[kind] : null
  return typeof raw === 'string' && Object.hasOwn(REST_SOUNDS, raw) ? raw : null
}

/** Gives a kind of rest its own sound on a store draft; null takes it back to the rest's. */
export function setKindSound(s: SoundState, kind: string, value: string | null | undefined): void {
  if (!REST_KINDS.includes(kind)) return
  const map: Record<string, unknown> = {
    ...(s.restSoundByKind && typeof s.restSoundByKind === 'object' ? s.restSoundByKind : {})
  }
  if (value == null || value === '') delete map[kind]
  else map[kind] = value
  if (Object.keys(map).length) s.restSoundByKind = map
  else delete s.restSoundByKind
}

/** What the timer plays for a slot: a built-in id. A rest of a known `kind` plays that kind's own
 *  sound when it was given one. */
export function toneFor(S: SoundState | null | undefined, slot: string = 'rest', kind: string | null = null): string {
  if (slot === 'rest' && kind) {
    const c = kindChoice(S, kind)
    if (c) return c
  }
  return slotChoice(S, slot)
}
