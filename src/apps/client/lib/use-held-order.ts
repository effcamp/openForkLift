import { useEffect, useState } from 'react'

/** How long a list may still move after it appears: the time the server takes to answer. */
export const SETTLE_MS = 1000

/** The rows in the order of `ids`; ones that are not in it come last, as they are. */
export function inOrder<T>(rows: readonly T[], ids: readonly string[], idOf: (row: T) => string): T[] {
  const place = new Map(ids.map((id, i) => [id, i]))
  const at = (row: T) => place.get(idOf(row)) ?? ids.length
  return [...rows].sort((a, b) => at(a) - at(b))
}

/**
 * Rows that stay where they are once the list has settled: what a later answer brings goes to the end,
 * so nothing moves under a finger. Another `key` (what the list is sorted by), or leaving the app, lets go.
 */
export function useHeldOrder<T>(rows: T[] | undefined, idOf: (row: T) => string, key: string): T[] | undefined {
  const [held, setHeld] = useState<{ key: string; ids: string[] } | null>(null)
  const kept = held?.key === key ? held.ids : null
  const ids = rows?.map(idOf).join(' ')
  useEffect(() => {
    if (ids === undefined || kept) return undefined
    const timer = setTimeout(() => setHeld({ key, ids: ids.split(' ') }), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [ids, kept, key])
  useEffect(() => {
    const away = () => {
      if (document.hidden) setHeld(null)
    }
    document.addEventListener('visibilitychange', away)
    return () => document.removeEventListener('visibilitychange', away)
  }, [])
  return rows && kept ? inOrder(rows, kept, idOf) : rows
}
