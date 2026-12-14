// Lets non-component modules (sheet flows) navigate. App registers the router's navigate.
/** The router's navigate, as far as these flows use it. */
export type NavOpts = { replace?: boolean; state?: unknown }
// React Router's navigate may hand back a promise; nothing here waits on it.
type Navigate = (to: string, opts?: NavOpts) => unknown
let _nav: Navigate = () => {}
export const setNav = (fn: Navigate): void => {
  _nav = fn
}
// `opts` goes to the router as is ({ replace: true }).
export const nav = (to: string, opts?: NavOpts): void => {
  if (opts) _nav(to, opts)
  else _nav(to)
}

// The route each history entry showed, by the router's index for it (App.jsx notes every one), so a
// back button that walks history (Settings) can say where it goes: the edge swipe back shows that
// page underneath while the finger moves (lib/edge-swipe-back.js).
const pathAt = new Map<number, { path: string; key: string | null }>()
// history.state is whatever the router and Modals.jsx put there.
const historyState = (): { idx?: unknown; openGymSheet?: unknown } | null =>
  (globalThis.history?.state as { idx?: unknown; openGymSheet?: unknown } | null | undefined) ?? null
const idxNow = (): number => {
  try {
    return Number(historyState()?.idx) || 0
  } catch {
    return 0
  }
}
export const notePath = (path: string, key?: string | null): void => {
  pathAt.set(idxNow(), { path, key: key || null })
}
export const pathBefore = (): string | null => (idxNow() > 0 ? pathAt.get(idxNow() - 1)?.path || null : null)
/** The router key of the entry before this one, when it showed `path`: the page underneath an
 *  edge swipe back is that entry's page, and a view keyed on its entry (Settings' search) reads it. */
export const keyBefore = (path: string): string | null => {
  const e = idxNow() > 0 ? pathAt.get(idxNow() - 1) : null
  return e?.path === path ? e.key : null
}

// Every open sheet sits on a history entry of its own (Modals.jsx), and closing it walks back
// only while the page is still where the sheet opened. A sheet that closes and moves to another
// page at once left that entry behind: back from the new page landed on it, the same page with
// no sheet, and the next back seemed to do nothing. The new page takes the sheet's entry instead.
export const onSheetEntry = (): boolean => {
  try {
    return !!historyState()?.openGymSheet
  } catch {
    return false
  }
}

export function closeThenNav(close: () => void, to: string): void {
  const replace = onSheetEntry()
  close()
  nav(to, replace ? { replace: true } : undefined)
}

// Into the workout screen: from the routine chooser (already #/workout) or from a sheet's entry,
// the session takes that entry, so one back leaves it rather than landing on itself.
export function navToWorkout(): void {
  const here = (globalThis.location?.hash || '').startsWith('#/workout')
  nav('/workout', here || onSheetEntry() ? { replace: true } : undefined)
}
