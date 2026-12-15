// The gym records' hooks (data/gym-records.ts) for a test that stands a plain function in for the
// store: useStore(selector) over a fixed S, with none of the subscribe() the real queries follow.
//   vi.mock('../data/gym-records.ts', () => import('../test-utils/gym-records.js'))
import { useStore } from '../store/useStore.ts'

const list = field => () => useStore(s => s.S)?.[field] ?? []
export const useWorkouts = list('workouts')
export const useRoutines = list('routines')
export const useWeighIns = list('bodyweight')
export const useMeasurements = list('measurements')
export const editGymRecords = edit => useStore.getState().update(edit)
