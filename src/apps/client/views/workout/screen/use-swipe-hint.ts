// The one-time swipe hint (v1.3.11): the first time the screen shows an unticked set with swiping
// on, that row nudges toward delete and toward copy, with a chip under it saying so. Seen once
// per person (S.hints, synced), not per device.
// It waits for a quiet moment: the nudge moves the row, and a tick tapped while it moves lands
// where the circle was a moment ago, so the tap is lost (iOS UI test, CI 10-13: the first set
// ticked a second after the workout opened never ticked). HINT_QUIET_MS without a touch first.
import { hasOpenSets } from '@forklift/core/cut-sets'
import type { SetRow } from '@forklift/core/model'
import { useEffect, useRef } from 'react'
import { useUI } from '../../../store/useUI.ts'
import type { Active, Live } from '../types.ts'
import { liveState, update } from './live.ts'
import { setUI } from './rows.ts'
import type { Session } from './session.ts'

// The last touch anywhere.
export const HINT_DELAY_MS = 600
export const HINT_QUIET_MS = 2500
let lastTouchAt = 0
if (typeof document !== 'undefined')
  document.addEventListener(
    'pointerdown',
    () => {
      lastTouchAt = Date.now()
    },
    true
  )
// Test seam: a fresh launch, nobody has touched anything yet.
export function _resetHintQuiet() {
  lastTouchAt = 0
}

// The first open set, the current exercise's first.
function firstOpenRow(A: Active): { idx: number; i: number } | null {
  const c = Math.min(Math.max(A.cur || 0, 0), A.entries.length - 1)
  for (const idx of [c, ...A.entries.keys()]) {
    const entry = A.entries[idx]
    if (entry && hasOpenSets(entry)) return { idx, i: entry.sets.findIndex((x: SetRow) => !x.done) }
  }
  return null
}

export function useSwipeHint({ S, A, wc, cur }: Session) {
  const hintSeen = !!S.hints?.swipeSets
  const hintTm = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => {
    if (!wc.swipeSets || hintSeen || !A.entries.length) return
    const startedAt = Date.now()
    let tm: ReturnType<typeof setTimeout> | undefined
    const quietIn = () => Math.max(HINT_DELAY_MS - (Date.now() - startedAt), lastTouchAt + HINT_QUIET_MS - Date.now())
    const later = () => {
      const wait = quietIn()
      if (wait > 0) {
        tm = setTimeout(later, wait)
        return
      }
      show()
    }
    const show = () => {
      const now = liveState()
      const at = now.active && !now.hints?.swipeSets ? firstOpenRow(now.active) : null
      if (!at) return
      update((s: Live) => {
        s.hints = { ...s.hints, swipeSets: true }
      })
      const id = Date.now()
      setUI({ swipeHint: { ...at, id } })
      clearTimeout(hintTm.current)
      hintTm.current = setTimeout(() => {
        if (useUI.getState().swipeHint?.id === id) setUI({ swipeHint: null })
      }, 6000)
    }
    later()
    return () => clearTimeout(tm)
  }, [wc.swipeSets, hintSeen, A.entries.length, cur])
  useEffect(
    () => () => {
      clearTimeout(hintTm.current)
      setUI({ swipeHint: null, setFlash: null })
    },
    []
  )
}
