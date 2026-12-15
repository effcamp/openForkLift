import { z } from 'zod'

/**
 * The person's "today": the client knows where it lives, the server only knows UTC. Between
 * midnight and 02:00 in Zurich the two disagree, so routes that care take the client's date
 * and only fall back to the server's when it is missing, malformed or more than a day and a half off.
 */
export function clientToday(value: string | null | undefined, now = new Date()): string {
  const server = now.toISOString().slice(0, 10)
  const d = z.iso.date().safeParse(value)
  if (!d.success) return server
  return Math.abs(Date.parse(d.data) - Date.parse(server)) <= 86_400_000 * 1.5 ? d.data : server
}
