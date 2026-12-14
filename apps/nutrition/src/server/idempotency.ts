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

export async function once(req: Request, db: Db, userId: string, run: () => Promise<Response>): Promise<Response> {
  // the outbox says whose write this is: a queue of one account must not land in another one
  // that is now signed in on the same browser
  const owner = req.headers.get('x-outbox-user')
  if (owner && owner !== userId) throw new HttpError(409, 'wrong_account', 'This change belongs to another account')
  const raw = req.headers.get('idempotency-key')?.trim()
  if (!raw) return run()
  if (raw.length > 100) throw new HttpError(400, 'invalid_idempotency_key', 'The Idempotency-Key is too long')
  // A key belongs to one route: the same key sent to another write must not replay this answer
  // there (a weigh-in reported as a logged food), and it can never meet the push reminders' own
  // claims (push:…) in the same table.
  const key = `${req.method} ${new URL(req.url).pathname} ${raw}`
  const where = and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key))
  // answers stored before keys were scoped (a retry queued across the upgrade): still replayed
  const [legacy] = await db
    .select()
    .from(idempotencyKeys)
    .where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, raw)))
    .limit(1)
  if (legacy && legacy.status > 0 && legacy.response !== null && !raw.startsWith('push:'))
    return replay(legacy.status, legacy.response)

  const [reserved] = await db
    .insert(idempotencyKeys)
    .values({ userId, key, status: 0, response: null })
    .onConflictDoNothing()
    .returning()
  if (!reserved) {
    const [hit] = await db.select().from(idempotencyKeys).where(where).limit(1)
    if (hit && hit.status > 0) return replay(hit.status, hit.response)
    if (hit && Date.now() - hit.createdAt.getTime() < STALE_MS)
      return json({ error: { code: 'in_progress', message: 'This change is being saved right now' } }, { status: 409 })
    // a reservation left behind by a crash: take it over
    await db.update(idempotencyKeys).set({ createdAt: new Date() }).where(where)
  }

  let res: Response
  try {
    res = await run()
  } catch (e) {
    await db.delete(idempotencyKeys).where(where)
    throw e
  }
  if (res.ok) {
    const data = await res
      .clone()
      .json()
      .catch(() => null)
    await db.update(idempotencyKeys).set({ status: res.status, response: data }).where(where)
    if (Math.random() < 0.02)
      await db
        .delete(idempotencyKeys)
        .where(lt(idempotencyKeys.createdAt, new Date(Date.now() - KEEP_MS)))
        .catch(() => {})
  } else {
    // only successes are remembered: a refused attempt may be retried and succeed
    await db.delete(idempotencyKeys).where(where)
  }
  return res
}

function replay(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'idempotent-replay': 'true'
    }
  })
}
