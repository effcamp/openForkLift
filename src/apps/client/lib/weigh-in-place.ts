// The one way weigh-ins of the scale and of openScale's history get into the log. Everything before it (whose
// weigh-in it is, what is in it, what the person sees) knows only these calls, and everything after it is a
// WeighInPlace: where the log is, and how an edit of it is made.
//
// **Not connected to the profile yet.** That waits for step 8 of the sync rewrite (#502): docs/design/SCALE.md,
// "What is left to connect". Until then there is no place in a release build, so the scale stays a try-out
// that saves nothing, and a debug build keeps weigh-ins in memory (weigh-in-stand-in.ts).
import {
  takeIn,
  undoTaken,
  type ScaleWeighIn,
  type Taken,
  type TakenIn,
  type WeighInLog
} from '@forklift/core/scale-log'
import type { ISODate, Millis } from '@forklift/core/model'
import { debugBuild } from './build-info.ts'

export interface WeighInPlace {
  /** The log as it is now, not to be changed. */
  log(): WeighInLog
  /** One edit of it: saved, and on its way to the server, when it returns. One that throws changes nothing. */
  edit(change: (log: WeighInLog) => void): void
  /** When this day's weigh-ins were deleted by hand, if they were. */
  deletedAt(day: ISODate): Millis | undefined
  /** Only pretends (a debug build). */
  standIn?: boolean
}

let place: Promise<WeighInPlace | null> | null = null
/** Where weigh-ins are saved, or null: then nothing is. */
export const weighInPlace = (): Promise<WeighInPlace | null> =>
  (place ??= (async () => ((await debugBuild()) ? (await import('./weigh-in-stand-in.ts')).standIn() : null))())

/**
 * Saves one weigh-in, or adds to the one it is the same as. Returns what undoes it. `again`: somebody asks for it, so
 * also when it was deleted from the log.
 */
export function saveWeighIn(at: WeighInPlace, w: ScaleWeighIn, again = false): TakenIn {
  return importWeighIns(at, [w], again)
}

/** Saves many in one edit. */
export function importWeighIns(at: WeighInPlace, weighIns: readonly ScaleWeighIn[], again = false): TakenIn {
  let taken: TakenIn | undefined
  at.edit(log => {
    taken = takeIn(log, weighIns, { deletedAt: day => at.deletedAt(day), again })
  })
  if (!taken) throw new Error('the log was not there')
  return taken
}

/** What importWeighIns would do. Changes nothing. */
export function previewImport(at: WeighInPlace, weighIns: readonly ScaleWeighIn[]): TakenIn {
  const { unit, bwDaily, bodyweight, bodyComp } = at.log()
  const copy = structuredClone({ unit, bwDaily, bodyweight: bodyweight ?? [], bodyComp: bodyComp ?? {} })
  return takeIn(copy, weighIns, { deletedAt: day => at.deletedAt(day) })
}

/** Takes back what saveWeighIn or importWeighIns did, the latest first. */
export function undoWeighIns(at: WeighInPlace, taken: readonly Taken[]): void {
  at.edit(log => {
    for (const t of [...taken].reverse()) undoTaken(log, t)
  })
}
