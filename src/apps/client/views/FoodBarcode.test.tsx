// @vitest-environment happy-dom
// A barcode that was not looked up is not one nobody knows: the screen says which of the two it is.
import { expect, it } from 'vitest'
import { foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { aDay } from '../test/utils/food-fixtures.ts'
import FoodBarcode from './FoodBarcode.tsx'

const CODE = '4006381333931'
const screen = foodScreen()
const open = async (answer: { providerErrors: string[]; busy?: true }) => {
  serveFood({
    'food.foods.barcode': () => ({ status: 'not_found', barcode: CODE, ...answer }),
    'food.diary.day': ({ date }: { date: string }) => aDay(date, []),
    'food.pantry.list': () => ({ items: [] })
  })
  await screen.open(`/food/barcode/${CODE}`, { '/food/barcode/:code': <FoodBarcode /> })
  await screen.get('Add this product')
}

it('nobody knows it', async () => {
  await open({ providerErrors: [] })
  expect(screen.page()).toContain(`No product has the barcode ${CODE} yet.`)
  expect(screen.has('Try again')).toBe(false)
})
it.each([
  [{ providerErrors: ['x'], busy: true as const }, 'Too many lookups in the last minute. Try again in a minute'],
  [{ providerErrors: ['x'] }, 'Open Food Facts could not be reached']
])('could not be looked up: %o', async (answer, why) => {
  await open(answer)
  expect(screen.page()).toContain(`${CODE} could not be looked up.`)
  expect(screen.page()).toContain(why)
  expect(screen.page()).not.toContain('No product has')
  expect(screen.has('Try again')).toBe(true)
})
