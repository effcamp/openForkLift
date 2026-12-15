// Idempotency-Key support for the writes the offline outbox retries. The first answer to a key
// is stored and replayed for every repeat, so a request that reached the server before the
// connection dropped never logs the same food twice.
//
// The key is reserved before the write runs (status 0), so two requests with the same key at
// the same moment (two tabs, or a retry while the first is still working) cannot both run:
// the second gets 409 "in_progress" and the outbox simply tries again a little later.
import { and, eq, lt } from 'drizzle-orm'
import type { Db } from '@/db'
import { idempotencyKeys } from '@/db/schema'
import { HttpError, json } from './http'

const KEEP_MS = 7 * 86_400_000
/** a reservation older than this belongs to a request that died with the server */
const STALE_MS = 2 * 60_000

interface Answer {
  status: number
  data: unknown
}

/**
 * Runs a write once per key. A key belongs to one route (`scope`: its method and path): the same
 * key sent to another write must not replay this answer there (a weigh-in reported as a logged
 * food), and it can never meet the push reminders' own claims (push:…) in the same table. The tRPC
 * procedure of a route passes that route's scope, so a write sent over REST and tried again over
 * tRPC, by an app updated in between, is still done once.
 */
export async function onceFor(db: Db, userId: string, scope: string, raw: string, run: () => Promise<Answer>): Promise<Answer & { replayed: boolean }> {
  if (raw.length > 100) throw new HttpError(400, 'invalid_idempotency_key', 'The Idempotency-Key is too long')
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

/** A REST write that the outbox may send twice: `run` gives its 201's body. */
export async function once(req: Request, db: Db, userId: string, run: () => Promise<unknown>): Promise<Response> {
  // the outbox says whose write this is: a queue of one account must not land in another one
  // that is now signed in on the same browser
  const owner = req.headers.get('x-outbox-user')
  if (owner && owner !== userId) throw new HttpError(409, 'wrong_account', 'This change belongs to another account')
  const raw = req.headers.get('idempotency-key')?.trim()
  if (!raw) return json(await run(), { status: 201 })
  const r = await onceFor(db, userId, `${req.method} ${new URL(req.url).pathname}`, raw, async () => ({ status: 201, data: await run() }))
  return json(r.data, { status: r.status, headers: r.replayed ? { 'idempotent-replay': 'true' } : {} })
}
