// @vitest-environment happy-dom
// The questions that make the first targets, answered in kJ: what is typed is what is saved, in whole kcal.
import { expect, it } from 'vitest'
import type { DayTargets, FoodSettings, FoodUser } from '@forklift/contract/food/types'
import { OFFLINE, foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { useStore } from '../store/useStore.ts'
import FoodSetup from './FoodSetup.tsx'

const screen = foodScreen()

it('saves the answers and the targets as they were changed, after a save that failed too', async () => {
  let user: FoodUser = { id: 'u', energyUnit: 'kj', unitSystem: 'metric', settings: {} }
  let targets: DayTargets | null = null
  const s = serveFood({
    'food.me.get': () => ({ user }),
    'food.me.update': ({ settings }: { settings: FoodSettings }) => {
      user = { ...user, settings: { ...user.settings, ...settings } }
      return { user }
    },
    'food.targets.set': (row: { targets: DayTargets }) => {
      targets = row.targets
      return { target: row }
    }
  })
  useStore.setState(st => ({ S: { ...st.S, unit: 'kg', bodyweight: [] } }))
  await screen.open('/food/targets/setup', { '/food/targets/setup': <FoodSetup /> })
  await screen.tap(/^Lose fat/)
  await screen.until(() => expect(screen.page()).toContain('About 0.5 kg a week'))
  await screen.tap('Female')
  await screen.type('Birth year', '1990')
  await screen.type('Height (cm)', '170')
  await screen.type('Weight (kg)', '70.5')
  await screen.type('Measured resting energy (kJ)', '6000')
  await screen.tap(/^Some moving/)
  await screen.type('Energy (kJ)', '9000')
  await screen.type('Protein (g)', '140')
  s.online = false
  await screen.tap('Save these targets')
  await screen.until(() => expect(screen.said()).toBe(OFFLINE))
  expect(await screen.value('Energy (kJ)')).toBe('9000')
  s.online = true
  await screen.tap('Save these targets')
  await screen.until(() => expect(screen.at()).toBe('/food/targets'))
  expect(targets).toMatchObject({ energy: 2151, protein: 140 })
  expect(user.settings.profile).toMatchObject({ goal: 'lose', sex: 'female', birthYear: 1990, restingKcal: 1434 })
  // the body is the gym's: a new weight is a weigh-in, once
  expect(useStore.getState().S).toMatchObject({ sex: 'female', birthYear: 1990, heightCm: 170 })
  expect(useStore.getState().S.bodyweight).toMatchObject([{ w: 70.5 }])
})
