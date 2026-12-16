// When a floating button shows (components/FoodFab.tsx): it steps aside while you read down the page
// and is back as soon as you go up, at the top, and at the very end, where the page has room for it.
const NUDGE = 6
const NEAR_TOP = 40

export interface ScrollStep {
  /** where the page was, and where it is now */
  from: number
  to: number
  /** how far it can scroll */
  end: number
  /** the screen's height */
  screen: number
}

export function fabShows(was: boolean, { from, to, end, screen }: ScrollStep): boolean {
  if (to <= NEAR_TOP || to >= end - NUDGE) return true
  // half a screen in one step is the app putting the page back where it was left, not a finger
  if (Math.abs(to - from) > screen / 2) return was
  if (to > from + NUDGE) return false
  if (to < from - NUDGE) return true
  return was
}
