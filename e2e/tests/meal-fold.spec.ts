// Every meal of the diary starts as one line, or open with the switch off (Settings → Food). Its
// arrow stays in one place, open or closed (issue #364).
import { expect, test } from '@playwright/test'
import { openApp } from '../open-app.ts'

test.use({ viewport: { width: 360, height: 780 }, hasTouch: true })

const PASSWORD = 'correct horse battery staple'
// a day of its own, far from what the other specs look at
const DAY = '2026-04-07'

test('meals start collapsed, open on a tap, and start open with the setting off', async ({ page, baseURL }) => {
  const headers = { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' }
  await expect(async () => {
    const made = await page.request.post('/api/register/password', {
      data: { name: 'Speedy', password: PASSWORD },
      headers
    })
    const ok =
      made.ok() || (await page.request.post('/api/login/password', { data: { password: PASSWORD }, headers })).ok()
    expect(ok).toBe(true)
  }).toPass()
  const post = async (path: string, data: unknown) =>
    expect((await page.request.post('/api/trpc/food.' + path, { headers, data })).ok(), path).toBe(true)
  const clear = async () => {
    const r = await page.request.get('/api/trpc/food.diary.day', { params: { input: JSON.stringify({ date: DAY }) } })
    const day = (await r.json()) as { result: { data: { meals: { entries: { id: string }[] }[] } } }
    for (const { id } of day.result.data.meals.flatMap(m => m.entries)) await post('diary.remove', { id })
  }
  const log = (mealSlot: string, name: string, nutrients: Record<string, number>) =>
    post('diary.add', {
      date: DAY,
      mealSlot,
      custom: { name, nutrients },
      amount: 1,
      unit: 'serving',
      sourceKind: 'custom'
    })
  await clear()
  await log('breakfast', 'Fold oats', { energy: 300, protein: 10, carbohydrate: 50, fat: 6 })
  await log('breakfast', 'Fold eggs', { energy: 150, protein: 12, carbohydrate: 1, fat: 10 })
  await log('lunch', 'Fold soup', { energy: 400, protein: 20, carbohydrate: 40, fat: 15 })

  const breakfast = page.getByRole('region', { name: 'Breakfast' })
  const lunch = page.getByRole('region', { name: 'Lunch' })
  const soup = lunch.getByRole('button', { name: /^Fold soup/ })
  const oats = breakfast.getByRole('button', { name: /^Fold oats/ })
  await openApp(page, `/#/food?date=${DAY}`, lunch.getByText('1 food', { exact: true }))
  await expect(oats).toHaveCount(0)
  await expect(soup).toHaveCount(0)
  for (const part of ['2 foods', 'Protein 22 g', 'Carbs 51 g', 'Fat 16 g']) await expect(breakfast).toContainText(part)
  await expect(breakfast).toContainText('450 kcal')

  // every meal, an empty one too, and the arrow does not move
  const arrow = (name: string) => page.getByRole('region', { name }).locator('.food-mealcard-c')
  // where it is on its card: a tap may scroll the page first
  const spot = async (name: string) => {
    const [card, at] = [await page.getByRole('region', { name }).boundingBox(), await arrow(name).boundingBox()]
    return card && at && { x: at.x - card.x, y: Math.round(at.y - card.y) }
  }
  for (const name of ['Breakfast', 'Lunch', 'Dinner', 'Snacks']) {
    const before = await spot(name)
    await page.getByRole('region', { name }).getByRole('button', { expanded: false }).click()
    await expect(page.getByRole('button', { name: `Collapse ${name}` })).toBeVisible()
    expect(await spot(name)).toEqual(before)
    await arrow(name).click()
    await expect(page.getByRole('button', { name: `Collapse ${name}` })).toHaveCount(0)
    expect(await spot(name)).toEqual(before)
  }
  // one opened does not close another
  await breakfast.getByRole('button').click()
  await lunch.getByRole('button').click()
  await expect(oats).toBeVisible()
  await expect(soup).toBeVisible()

  const setting = page.getByRole('switch', { name: 'Start with meals collapsed' })
  // the server has the change before the page goes: a setting left unsent would be lost with it
  const toggle = async () => {
    await openApp(page, '/#/settings/food', setting)
    const sent = page.waitForResponse(
      r => r.url().includes('sync.push') && r.ok() && !!r.request().postData()?.includes('foldMeals')
    )
    await setting.click()
    await sent
  }
  await toggle()
  await openApp(page, `/#/food?date=${DAY}`, oats)
  await breakfast.getByRole('button', { name: 'Collapse Breakfast' }).click()
  await expect(oats).toHaveCount(0)

  // as it was, for the other specs
  await toggle()
  await expect(setting).toBeChecked()
  await clear()
})
