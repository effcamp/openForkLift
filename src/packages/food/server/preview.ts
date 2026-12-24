// A write that is shown before it is saved: a token's (src/services/api/trpc/token-food.ts). The preview runs
// the save itself and takes it back, so what it answers is what a save would store, down to the rounding.
import { createHash } from 'node:crypto'
import type { Db } from '@/db'

/** Thrown to take a dry run's rows back out. */
class DryRun extends Error {}

/** Runs `write` in a transaction, which a dry run leaves without a trace. */
export async function savedOrShown<T>(db: Db, dryRun: boolean, write: (tx: Db) => Promise<T>): Promise<T> {
  let out: { is: T } | undefined
  try {
    await db.transaction(async (tx) => {
      out = { is: await write(tx as unknown as Db) }
      if (dryRun) throw new DryRun()
    })
  } catch (e) {
    if (!(e instanceof DryRun)) throw e
  }
  return out!.is
}

/** A short digest of what a person was shown: a save that would store something else has another. */
export const digestOf = (shown: unknown) => createHash('sha256').update(JSON.stringify(shown)).digest('base64url').slice(0, 16)

/** Numbers by nutrient, in one order whatever order they were stored in. */
export const inOrder = (n: object) => Object.entries(n).sort(([a], [b]) => (a < b ? -1 : 1))
