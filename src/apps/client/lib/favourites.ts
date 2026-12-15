// Favourite exercises (issue #6): a personal shortlist that floats to the top of the picker,
// the Library and the muscle explorer so building a routine takes fewer scrolls.
//
// Stored as a flat id list in synced state (S.favEx) — catalogue or custom ids alike. It is
// personal to this profile. Profiles written before the field existed simply have no list, hence
// every reader tolerates undefined.

import type { State } from '@forklift/core/model'

/** What these helpers read of the profile. */
type FavState = Pick<State, 'favEx' | 'routines' | 'workouts'> | Partial<State> | null | undefined
type WithId = { id: string }

export const favIds = (S: FavState): string[] => (Array.isArray(S?.favEx) ? S.favEx : [])

export const isFav = (S: FavState, id: string): boolean => favIds(S).includes(id)

/** Flip one exercise in a state draft. Returns true when it is a favourite afterwards. */
export function toggleFav(s: { favEx?: string[] }, id: string): boolean {
  const list = favIds(s)
  const on = !list.includes(id)
  s.favEx = on ? [...list, id] : list.filter(x => x !== id)
  return on
}

/**
 * Favourites first, everything else after — both halves keep the order they came in, so a
 * list that is already sorted by name (or by usage) stays that way within each half.
 */
export function sortFavouritesFirst<T extends WithId>(list: T[], S: FavState): T[] {
  const fav = favIds(S)
  if (!fav.length) return list
  const set = new Set(fav)
  return [...list.filter(e => set.has(e.id)), ...list.filter(e => !set.has(e.id))]
}

/**
 * A search's results the way a person scans them: favourites, then the exercises they have
 * already logged or planned (`usage`: id -> count, the picker's "Chosen"), then the rest. Each
 * group keeps the search's own order. Someone who imported years of history types "press" and
 * wants their press on top, not the best name match among 5,000.
 */
export function sortYoursFirst<T extends WithId>(list: T[], S: FavState, usage?: Record<string, number> | null): T[] {
  const fav = new Set(favIds(S))
  const group = (e: T) => (fav.has(e.id) ? 0 : usage?.[e.id] ? 1 : 2)
  if (!fav.size && !list.some(e => usage?.[e.id])) return list
  return [0, 1, 2].flatMap(g => list.filter(e => group(e) === g))
}

/** How often each exercise sits in a routine or a logged workout: id -> count. */
export function usageOf(S: FavState): Record<string, number> {
  const u: Record<string, number> = {}
  for (const r of S?.routines ?? []) for (const e of r.ex ?? []) u[e.id] = (u[e.id] || 0) + 1
  for (const w of S?.workouts ?? []) for (const e of w.entries ?? []) u[e.id] = (u[e.id] || 0) + 1
  return u
}
