// A database with a profile in it, for the tests: the document written the way a token's write is.
import { TABLE_NAMES, loadProfile, writeDiff } from '../index.ts'
import type { Db } from '../index.ts'

/** Makes the records what the document says, as edited at `at`: what it no longer has is deleted. Returns how many were
    written. */
export const writeWhole = async (db: Db, S: Record<string, unknown>, at?: number): Promise<number> =>
  (await writeDiff(db, await loadProfile(db), S, at)).written

/** The same for records nobody edited, as the ones of a profile from before edits had a time: they lose to any edit. */
export async function fill(db: Db, S: Record<string, unknown>): Promise<void> {
  await writeWhole(db, S)
  await db.$client.unsafe(
    Object.values(TABLE_NAMES)
      .map(t => `update ${t} set edited_at = null, moved_at = null`)
      .join('; ')
  )
}

/** Says the profile is in `to`, with every number still in the unit it was: what an app from before the server switched
    the unit left when it stopped halfway through doing that itself. */
export async function halfway(db: Db, to: 'kg' | 'lb'): Promise<void> {
  const at = Date.now()
  for (const [id, data] of Object.entries({ unit: to, unitSet: { at, convert: true } })) {
    const row = { id, data: JSON.stringify(data), edited_at: at, unit: to, deleted_at: null }
    await db.$client`insert into gym.settings ${db.$client(row)}
      on conflict (id) do update set ${db.$client(row, 'data', 'unit', 'deleted_at')},
      edited_at = greatest(settings.edited_at, ${at}), seq = nextval('core.change_seq')`
  }
}
