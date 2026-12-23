// The one way weigh-ins of the scale and of openScale's history get into the log (core/scale-log.ts says what they do
// there). Each is an edit like any other: kept on this phone when it is made, connected or not, and sent after.
import { takeIn, undoTaken, type ScaleWeighIn, type Taken, type TakenIn } from '@forklift/core/scale-log'
import type { ISODate, Millis, State } from '@forklift/core/model'
import { saveGymRecords } from '../store/gym-records.ts'
import { useStore } from '../store/useStore.ts'
import { deletedNow } from './health-sync.ts'

/** The log as it is now, not to be changed. */
export const theLog = (): State => useStore.getState().S

// Days that were deleted whole, by a version that noted no more than that.
const deletedAt = (S: State) => {
  const { bodyweight } = deletedNow(S)
  return (day: ISODate): Millis | undefined => bodyweight[day]
}

/** What an edit did, there at once, and whether it is on the disk. `did` null: it could not be made, and changed nothing. */
interface Saving {
  did: TakenIn | null
  saved: Promise<boolean>
}
function put(weighIns: readonly ScaleWeighIn[], again = false): Saving {
  let did: TakenIn | null = null
  const saved = saveGymRecords(S => {
    did = takeIn(S, weighIns, { deletedAt: deletedAt(S), again })
  })
  return { did, saved }
}

/** Saves one weigh-in, or adds to the one it is the same as. `again`: somebody asks for it, so also when it was deleted from
    the log. */
export const saveWeighIn = (w: ScaleWeighIn, again = false): Saving => put([w], again)

/** Saves all of them or none. Throws when it is none. */
export async function importWeighIns(weighIns: readonly ScaleWeighIn[]): Promise<TakenIn> {
  const { did, saved } = put(weighIns)
  if (did && (await saved)) return did
  // What did not fit on the phone does not stay in memory either.
  if (did) await undoWeighIns([did])
  throw new Error('not saved')
}

/** What importWeighIns would do. Changes nothing. */
export function previewImport(weighIns: readonly ScaleWeighIn[]): TakenIn {
  const S = theLog()
  return takeIn({ ...S }, weighIns, { deletedAt: deletedAt(S) })
}

/** Takes back what saveWeighIn or importWeighIns did, the latest first. `goneAt`: what was new counts as deleted then. False
    when it is not saved. */
export const undoWeighIns = (taken: readonly Taken[], goneAt?: Millis): Promise<boolean> =>
  saveGymRecords(S => {
    for (const t of [...taken].reverse()) undoTaken(S, t, goneAt)
  })
