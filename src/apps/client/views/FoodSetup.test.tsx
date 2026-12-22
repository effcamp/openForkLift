// @vitest-environment happy-dom
// The questions that make the first targets, answered in kJ: what is typed is what is saved, in whole kcal.
import { act } from 'react'
import { expect, it } from 'vitest'
import { todayISO } from '@forklift/core/format'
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

const known = (goal: string, checkIn?: object) => ({
  id: 'u',
  energyUnit: 'kcal',
  unitSystem: 'metric',
  settings: {
    profile: { goal, sex: 'male', birthYear: 1990, heightCm: 180, everyday: 'mixed', trainingDays: 3 },
    checkIn
  }
})
let sent: FoodSettings = {}
const setup = async (goal: string, S: Record<string, unknown>, checkIn?: object) => {
  serveFood({
    'food.me.get': () => ({ user: known(goal, checkIn) }),
    'food.me.update': ({ settings }: { settings: FoodSettings }) => {
      sent = settings
      return { user: known(goal, checkIn) }
    },
    'food.targets.set': (row: { targets: DayTargets }) => ({ target: row })
  })
  const bodyweight = [{ d: todayISO(), w: 82.5, t: Date.now() }]
  useStore.setState(st => ({ S: { ...st.S, unit: 'kg', bodyweight, ...S } }))
  await screen.open('/food/targets/setup', { '/food/targets/setup': <FoodSetup /> })
  await screen.tap(goal === 'gain' ? /^Build muscle/ : /^Lose fat/)
}

it('asks for a goal weight that fits when the old one lies the other way', async () => {
  await setup('gain', { targetW: 77 })
  await screen.until(() => expect(screen.page()).toContain('Your goal weight is 77 kg, which is not above'))
  await screen.tap(/^Some moving/)
  await screen.tap('Male')
  expect((await screen.get('Save these targets')).hasAttribute('disabled')).toBe(true)
  await screen.type('Goal weight (kg)', '88')
  await screen.tap('Save these targets')
  await screen.until(() => expect(screen.at()).toBe('/food/targets'))
  expect(useStore.getState().S.targetW).toBe(88)
})

it('drops a losing pace of the check-in when the goal is to gain', async () => {
  await setup('gain', { targetW: 77 }, { kgPerWeek: -0.5, taper: false })
  await screen.tap(/^Some moving/)
  await screen.tap('Male')
  await screen.type('Goal weight (kg)', '88')
  await screen.tap('Save these targets')
  await screen.until(() => expect(screen.at()).toBe('/food/targets'))
  expect(sent.checkIn).toEqual({ taper: false })
})

it('asks when losing with a goal weight above too, and an emptied one is none', async () => {
  await setup('lose', { targetW: 90 })
  await screen.until(() => expect(screen.page()).toContain('Your goal weight is 90 kg, which is not below'))
  await screen.tap(/^Some moving/)
  await screen.tap('Male')
  await screen.type('Goal weight (kg)', '')
  await screen.tap('Save these targets')
  await screen.until(() => expect(screen.at()).toBe('/food/targets'))
  expect(useStore.getState().S.targetW).toBeNull()
})

it('says nothing about a goal weight that fits, and leaves it', async () => {
  await setup('gain', { targetW: 90 })
  await screen.get('Weight (kg)')
  expect(screen.page()).not.toContain('Your goal weight')
})

it('shows the weight in the unit beside it when that changes under the open form', async () => {
  await setup('lose', { targetW: null })
  expect(await screen.value('Weight (kg)')).toBe('82.5')
  const lb = (w: number) =>
    useStore.setState(st => ({
      S: { ...st.S, unit: 'lb', bodyweight: [{ d: todayISO(), w, t: Date.now() }] }
    }))
  await act(async () => lb(181.9))
  expect(await screen.value('Weight (lb)')).toBe('181.9')
  await screen.type('Weight (lb)', '180')
  await act(async () =>
    useStore.setState(st => ({
      S: { ...st.S, unit: 'kg', bodyweight: [{ d: todayISO(), w: 82.5, t: Date.now() }] }
    }))
  )
  expect(await screen.value('Weight (kg)')).toBe('81.6')
})
