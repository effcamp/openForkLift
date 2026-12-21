import { z } from 'zod'
import { dayOf, daysBetween } from '@forklift/core/time'

/**
 * The person's "today": the client knows where it lives, the server only knows UTC. Between
 * midnight and 02:00 in Zurich the two disagree, so routes that care take the client's date
 * and only fall back to the server's when it is missing, malformed or more than a day off.
 */
export function clientToday(value: string | null | undefined, now = new Date()): string {
  const server = dayOf(now.getTime(), 'UTC')
  const d = z.iso.date().safeParse(value)
  if (!d.success) return server
  return Math.abs(daysBetween(server, d.data)) <= 1 ? d.data : server
}
