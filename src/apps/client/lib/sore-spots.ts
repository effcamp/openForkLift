// Where it is sore: the places the daily check-in offers after "Sore" or "Meh" (lib/daily-form.ts), named the way people
// say them. They are the muscle groups of the explorer (lib/muscle-filter.ts), with the lower back and the parts of the
// legs apart. A day stores their ids, so an id never changes its meaning.
import { MUSCLE_NAME, loadOfWorkouts } from '@forklift/core/muscles'
import { DAY_MS, addDays } from '@forklift/core/time'
import type { ISODate, State } from '@forklift/core/model'
import { activityStimuli } from './activities.ts'
import { groupTerm, termMuscles } from './muscle-filter.ts'

export type SpotId =
  'shoulders' | 'chest' | 'back' | 'arms' | 'abs' | 'lower-back' | 'glutes' | 'quads' | 'hamstrings' | 'calves'
export interface Spot {
  id: SpotId
  name: string
  /** The muscles of the body map it stands for. Each is in one place only. */
  muscles: readonly string[]
}

const group = (id: string): string[] => termMuscles(groupTerm(id))
const nameOf = (slug: string): string => MUSCLE_NAME[slug] ?? slug

/** Every place, from the top of the body to the bottom: the order they are always shown in. */
export const SPOTS: readonly Spot[] = [
  { id: 'shoulders', name: 'Shoulders', muscles: group('shoulders') },
  { id: 'chest', name: 'Chest', muscles: group('chest') },
  { id: 'back', name: 'Back', muscles: group('back').filter(m => m !== 'lower-back') },
  { id: 'arms', name: 'Arms', muscles: group('arms') },
  { id: 'abs', name: 'Abs', muscles: group('core') },
  { id: 'lower-back', name: nameOf('lower-back'), muscles: ['lower-back'] },
  { id: 'glutes', name: nameOf('gluteal'), muscles: ['gluteal'] },
  // The hip flexors are the top of the front of the thigh, the adductors most of what is inside and behind it.
  { id: 'quads', name: nameOf('quadriceps'), muscles: ['quadriceps', 'hip-flexors'] },
  { id: 'hamstrings', name: nameOf('hamstring'), muscles: ['hamstring', 'adductors'] },
  { id: 'calves', name: nameOf('calves'), muscles: ['calves', 'tibialis'] }
]

/** The known places in a stored list, each once, top to bottom. */
export const spotsIn = (v: unknown): SpotId[] =>
  Array.isArray(v) ? SPOTS.filter(s => v.includes(s.id)).map(s => s.id) : []

/** The body map's muscles the places stand for. */
export const spotMuscles = (ids: readonly SpotId[]): string[] =>
  SPOTS.filter(s => ids.includes(s.id)).flatMap(s => s.muscles)

/** How many places are offered at first, and how many days back "lately" goes: soreness is gone after about that. */
export const FIRST_SPOTS = 6
export const LATELY_DAYS = 4
// Who trained fewer places lately gets these too, the ones that are sore most often first.
const USUAL: readonly SpotId[] = ['quads', 'glutes', 'hamstrings', 'chest', 'back', 'shoulders']

/**
 * The places offered at first: those worked most in the last days, sport outside the gym included, top to bottom.
 * How much was done only says which ones, never their order.
 */
export function firstSpots(S: Partial<State>, today: ISODate, now: number = Date.now()): SpotId[] {
  const since = addDays(today, -LATELY_DAYS)
  const load = { ...loadOfWorkouts((S.workouts ?? []).filter(w => w.d >= since && w.d <= today)) }
  for (const a of activityStimuli(S, now, LATELY_DAYS * DAY_MS))
    for (const [slug, sets] of Object.entries(a.sets)) load[slug] = (load[slug] || 0) + sets
  // By its most worked muscle, so that a place of three muscles is not ahead of one that is a single muscle.
  const worked = (s: Spot) => Math.max(...s.muscles.map(m => load[m] || 0))
  const lately = SPOTS.filter(s => worked(s) > 0).sort((a, b) => worked(b) - worked(a))
  const picked = new Set<SpotId>()
  for (const id of [...lately.map(s => s.id), ...USUAL]) if (picked.size < FIRST_SPOTS) picked.add(id)
  return SPOTS.filter(s => picked.has(s.id)).map(s => s.id)
}
