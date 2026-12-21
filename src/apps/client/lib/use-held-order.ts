import { useEffect, useState } from 'react'

/** How long a list waits for the server before it shows what this device has. */
export const WAIT_MS = 500

/** The rows in the order of `ids`; ones that are not in it come last, as they are. */
export function inOrder<T>(rows: readonly T[], ids: readonly string[], idOf: (row: T) => string): T[] {
  const place = new Map(ids.map((id, i) => [id, i]))
  const at = (row: T) => place.get(idOf(row)) ?? ids.length
  return [...rows].sort((a, b) => at(a) - at(b))
}

/**
 * Rows that never move once they show: what a later answer adds goes to the end, so nothing slips under
 * a finger. While the server is being asked (`asking`) they wait for it, but not for long. Another `key`
 * (what the list is sorted by), or coming back to the app, starts over; until then a list that was there stays.
 */
export function useHeldOrder<T>(
  rows: T[] | undefined,
  { idOf, key, asking }: { idOf: (row: T) => string; key: string; asking: boolean }
): T[] | undefined {
  const [visit, setVisit] = useState(0)
  const now = `${visit} ${key}`
  const [waited, setWaited] = useState('')
  const [held, setHeld] = useState<{ key: string; now: string; ids: string[] }>({ key: '', now: '', ids: [] })
  useEffect(() => {
    const timer = setTimeout(() => setWaited(now), WAIT_MS)
    return () => clearTimeout(timer)
  }, [now])
  useEffect(() => {
    const back = () => {
      if (!document.hidden) setVisit(n => n + 1)
    }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [])

  const ids = held.now === now ? held.ids : []
  if (!rows) return undefined
  if (asking && !ids.length && waited !== now) return held.key === key ? inOrder(rows, held.ids, idOf) : undefined
  const added = rows.map(idOf).filter(id => !ids.includes(id))
  if (added.length) setHeld({ key, now, ids: [...ids, ...added] })
  return inOrder(rows, ids, idOf)
}
