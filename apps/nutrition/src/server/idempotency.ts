// Retry keys for the writes the offline outbox sends again. The first answer to a key
// is stored and replayed for every repeat, so a request that reached the server before the
// connection dropped never logs the same food twice.
//
// The key is reserved before the write runs (status 0), so two requests with the same key at
// the same moment (two tabs, or a retry while the first is still working) cannot both run:
// the second gets 409 "in_progress" and the outbox simply tries again a little later.
import { and, eq, lt } from 'drizzle-orm'
import type { Db } from '@/db'
import { idempotencyKeys } from '@/db/schema'
import { HttpError } from './http'

const KEEP_MS = 7 * 86_400_000
/** a reservation older than this belongs to a request that died with the server */
const STALE_MS = 2 * 60_000

interface Answer {
  status: number
  data: unknown
}

/**
 * Runs a write once per key. A key belongs to one operation (`scope`): the same key sent to another
 * write must not replay this answer there, and it can never meet the push reminders' own claims
 * (push:…) in the same table.
 */
export async function onceFor(db: Db, userId: string, scope: string, raw: string, run: () => Promise<Answer>): Promise<Answer & { replayed: boolean }> {
  if (raw.length > 100) throw new HttpError(400, 'invalid_idempotency_key', 'The retry key is too long')
  const key = `${scope} ${raw}`
  const where = and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key))
  // answers stored before keys were scoped (a retry queued across the upgrade): still replayed
  const [legacy] = await db.select().from(idempotencyKeys).where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, raw))).limit(1)
  if (legacy && legacy.status > 0 && legacy.response !== null && !raw.startsWith('push:')) return { status: legacy.status, data: legacy.response, replayed: true }

  const [reserved] = await db.insert(idempotencyKeys).values({ userId, key, status: 0, response: null }).onConflictDoNothing().returning()
  if (!reserved) {
    const [hit] = await db.select().from(idempotencyKeys).where(where).limit(1)
    if (hit && hit.status > 0) return { status: hit.status, data: hit.response, replayed: true }
    if (hit && Date.now() - hit.createdAt.getTime() < STALE_MS) throw new HttpError(409, 'in_progress', 'This change is being saved right now')
    // a reservation left behind by a crash: take it over
    await db.update(idempotencyKeys).set({ createdAt: new Date() }).where(where)
  }

  let res: Answer
  try {
    res = await run()
  } catch (e) {
    // only successes are remembered: a refused attempt may be retried and succeed
    await db.delete(idempotencyKeys).where(where)
    throw e
  }
  await db.update(idempotencyKeys).set({ status: res.status, response: res.data }).where(where)
  if (Math.random() < 0.02) await db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, new Date(Date.now() - KEEP_MS))).catch(() => {})
  return { ...res, replayed: false }
}
