// @vitest-environment happy-dom
// Taking a meal out of the diary that the meal plan puts something in: it asks where that goes, and
// saves both at once.
import { expect, it } from 'vitest'
import type { FoodSettings as Settings, FoodUser } from '@forklift/contract/food/types'
import { foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import FoodSettings from './FoodSettings.tsx'

const screen = foodScreen()
const MEAL = '00000000-0000-4000-8000-000000000001'
const line = (id: string, slot: string) => ({ id, mealId: MEAL, slot, days: [1] })

async function open() {
  let user: FoodUser = {
    id: 'u',
    energyUnit: 'kcal',
    unitSystem: 'metric',
    settings: {
      mealSlots: ['Breakfast', 'Lunch', 'Dinner', 'Snacks'].map(name => ({ id: name.toLowerCase(), name })),
      mealPlan: [line('a', 'breakfast'), line('b', 'dinner')]
    }
  }
  const s = serveFood({
    'food.me.get': () => ({ user }),
    'food.me.update': ({ settings }: { settings: Settings }) => {
      user = { ...user, settings: { ...user.settings, ...settings } }
      return { user }
    }
  })
  await screen.open('/settings/food', { '/settings/food': <FoodSettings /> })
  return s
}

it('moves what is planned in a meal taken out to the one picked', async () => {
  const s = await open()
  await screen.tap('Remove Breakfast')
  await screen.tap('Move to Lunch')
  // and that one goes too: its plan is asked about again
  await screen.tap('Remove Lunch')
  await screen.tap('Move to Snacks')
  await screen.tap('Save meals')
  await screen.until(() => expect(s.sent('food.me.update')).toHaveLength(1))
  expect(s.sent('food.me.update')).toMatchObject([
    {
      settings: {
        mealSlots: [{ id: 'dinner' }, { id: 'snacks' }],
        mealPlan: [line('a', 'snacks'), line('b', 'dinner')]
      }
    }
  ])
})

it('takes it out of the plan, or keeps the meal', async () => {
  const s = await open()
  await screen.tap('Remove Dinner')
  await screen.tap('Cancel')
  await screen.get('Remove Dinner')
  await screen.tap('Remove Dinner')
  await screen.tap('Take out of the meal plan')
  await screen.tap('Save meals')
  await screen.until(() => expect(s.sent('food.me.update')).toHaveLength(1))
  expect(s.sent('food.me.update')).toMatchObject([{ settings: { mealPlan: [line('a', 'breakfast')] } }])
})

it('asks nothing for a meal with nothing planned, and leaves the plan alone', async () => {
  const s = await open()
  await screen.tap('Remove Snacks')
  await screen.tap('Save meals')
  await screen.until(() => expect(s.sent('food.me.update')).toHaveLength(1))
  expect(s.sent('food.me.update')[0]).not.toHaveProperty('settings.mealPlan')
})
