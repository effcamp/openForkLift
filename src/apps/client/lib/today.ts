// Today, for what stays on screen: a page left open past midnight, or brought back to the front the
// next morning, moves to the new day by itself (issue #92). App.tsx asks it for the whole page, so a
// screen just reads todayISO() as it draws.
import { useSyncExternalStore } from 'react'
import { todayISO } from '@forklift/core/format'
import { addDays, instantAt } from '@forklift/core/time'

/** The longest wait before looking again: the clock or the zone can change with the app open. */
const LOOK_MS = 60_000

/** Calls `changed` at each local midnight while the page shows, and as it is shown again. */
function subscribe(changed: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const look = () => {
    clearTimeout(timer)
    if (document.hidden) return
    const midnight = instantAt(addDays(todayISO(), 1), '00:00')
    timer = setTimeout(look, Math.min(LOOK_MS, Math.max(1, midnight - Date.now())))
    changed()
  }
  look()
  document.addEventListener('visibilitychange', look)
  return () => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', look)
  }
}

/** Today on this device, YYYY-MM-DD; draws again when the day changes. */
export const useToday = (): string => useSyncExternalStore(subscribe, todayISO)
