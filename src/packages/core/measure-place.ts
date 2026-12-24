// Where exactly the tape was at a spot (#552): one picture and a short note, to find the same place again next time.
//
//   S.measureSpots = { thighLeft: { m: MediaRef, note: '15 cm above the kneecap', _ts } }
//
// One picture per spot, the first one, until somebody replaces it: compared with the last one the place would wander a
// little each time. The file is kept as every photo is (media-refs.ts). No API token reads any of this (synced.ts).
//
// docs/design/MEASURING.md
import { normalizeMediaRef, type MediaRef } from './media-refs.ts'
import type { MeasureSpot, Millis } from './model.ts'

export const PLACE_NOTE_MAX = 200

export interface PlaceState {
  measureSpots?: Record<string, MeasureSpot | undefined>
}
export interface Place {
  photo: MediaRef | null
  note: string
}

/** What is kept of a spot's place. */
export function keptPlace(S: PlaceState, key: string): Place {
  const kept = S.measureSpots?.[key]
  const photo = normalizeMediaRef(kept?.m)
  return { photo: photo?.kind === 'image' ? photo : null, note: kept?.note ?? '' }
}

// ---------------------------------------------------------------- the edits --

const editPlace = (S: PlaceState, key: string, now: Millis, change: (was: MeasureSpot) => MeasureSpot): void => {
  const spots = (S.measureSpots ??= {})
  const next = change({ ...spots[key], _ts: now })
  if (next.m || next.note) spots[key] = next
  // oxlint-disable-next-line typescript/no-dynamic-delete -- the places are kept by spot
  else delete spots[key]
}

/** Puts this picture in place of the one there was; null takes it away. */
export const setPlacePhoto = (S: PlaceState, key: string, photo: MediaRef | null, now: Millis): void =>
  editPlace(S, key, now, ({ m: _was, ...rest }) => (photo ? { ...rest, m: photo } : rest))

export function setPlaceNote(S: PlaceState, key: string, note: string, now: Millis): void {
  const text = note.trim().slice(0, PLACE_NOTE_MAX)
  if (text === keptPlace(S, key).note) return
  editPlace(S, key, now, ({ note: _was, ...rest }) => (text ? { ...rest, note: text } : rest))
}
