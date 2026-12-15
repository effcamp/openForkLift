// The gym records' hooks (store/gym-records.ts) for a test that stands a plain function in for the
// store: useStore(selector) over a fixed S, with none of the subscribe() the real queries follow.
//   vi.mock('../../store/gym-records.ts', () => import('./gym-records.ts'))
import { useStore } from '../../store/useStore.ts'
import type * as Real from '../../store/gym-records.ts'
import type { State } from '../../types/model.ts'

// Such a stand-in often holds only the parts of the profile its test needs, or none of it.
const useProfile = () => useStore(s => s.S) as Partial<State> | undefined
export const useWorkouts: typeof Real.useWorkouts = () => useProfile()?.workouts ?? []
export const useRoutines: typeof Real.useRoutines = () => useProfile()?.routines ?? []
export const useWeighIns: typeof Real.useWeighIns = () => useProfile()?.bodyweight ?? []
export const useMeasurements: typeof Real.useMeasurements = () => useProfile()?.measurements ?? []
export const editGymRecords: typeof Real.editGymRecords = edit => useStore.getState().update(edit)
