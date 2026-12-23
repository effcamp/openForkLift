// A place for weigh-ins that only pretends, for the debug build (weigh-in-place.ts): the profile's own log as
// it is, with the edits made here on top, in memory until the app closes. Nothing of it is saved or sent.
import type { WeighInLog } from '@forklift/core/scale-log'
import { useStore } from '../store/useStore.ts'
import type { WeighInPlace } from './weigh-in-place.ts'

export function standIn(): WeighInPlace {
  const edits: ((log: WeighInLog) => void)[] = []
  const log = (): WeighInLog => {
    const { unit, bwDaily, bodyweight, bodyComp } = useStore.getState().S
    const copy = structuredClone({
      unit,
      bwDaily,
      bodyweight: bodyweight ?? [],
      bodyComp: bodyComp ?? {}
    }) as WeighInLog
    for (const edit of edits) edit(copy)
    return copy
  }
  return {
    standIn: true,
    log,
    edit(change) {
      change(log())
      edits.push(change)
    },
    deletedAt: day => {
      const gone = useStore.getState().S.deleted as { bodyweight?: Record<string, unknown> } | undefined
      return Number(gone?.bodyweight?.[day]) || undefined
    }
  }
}
