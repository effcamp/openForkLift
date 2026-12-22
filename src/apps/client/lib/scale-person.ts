// Whose body the scale's values are worked out for: the profile's sex, year of birth and height, and
// what the food setup knows where the profile says nothing.
import { useQuery } from '@tanstack/react-query'
import { scalePerson, type ScaleMissing, type ScalePerson } from '@forklift/core/scale'
import type { State } from '@forklift/core/model'
import { useStore } from '../store/useStore.ts'
import { useScale } from '../store/useScale.ts'
import { userQuery } from './food-queries.ts'
import { useToday } from './today.ts'

type Body = Pick<State, 'sex' | 'birthYear' | 'heightCm'>

/** Asks the server only with the scale's switch on, and only when the profile leaves something open. */
export function useScalePerson(): { person: ScalePerson | null; missing: ScaleMissing[] } {
  const sex = useStore(s => s.S.sex)
  const birthYear = useStore(s => s.S.birthYear)
  const heightCm = useStore(s => s.S.heightCm)
  const signedIn = useStore(s => !!s.user)
  const on = useScale(s => s.on)
  const own: Body = { sex, birthYear, heightCm }
  const year = Number(useToday().slice(0, 4))
  const mine = scalePerson(own, year)
  const food = useQuery({ ...userQuery(), enabled: on && signedIn && !mine.person }).data?.settings.profile
  return mine.person || !food ? mine : scalePerson(merged(own, food), year)
}

/** The gym's own answers win over the copies the food setup saved, as everywhere (lib/food-how.ts bodyProfile). */
export function merged(own: Body, food: { sex?: unknown; calcAs?: unknown; birthYear?: unknown; heightCm?: unknown }) {
  const sex = own.sex === 'male' || own.sex === 'female' ? own.sex : food.sex
  return {
    sex,
    calcAs: food.calcAs,
    birthYear: Number(own.birthYear) > 0 ? own.birthYear : food.birthYear,
    heightCm: Number(own.heightCm) > 0 ? own.heightCm : food.heightCm
  }
}
