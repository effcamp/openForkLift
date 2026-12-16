// A planned meal waits in its meal today and ahead, can be skipped on one day, and is gone once its
// day is over (issue #332).
import { expect, test } from '@playwright/test'
import { openApp } from '../open-app.ts'

test.use({ viewport: { width: 360, height: 780 }, hasTouch: true })

const PASSWORD = 'correct horse battery staple'

test('skip a planned meal on one day, and none wait on days gone by', async ({ page, baseURL }) => {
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
  const call = async (path: string, data: unknown) => {
    const r = await page.request.post('/api/trpc/' + path, { headers, data })
    expect(r.ok(), path).toBe(true)
    return ((await r.json()) as { result: { data: Record<string, { id: string }> } }).result.data
  }
  const custom = { name: 'Planned smoothie', nutrients: { energy: 590 } }
  const entry = await call('food.diary.add', {
    date: '2026-02-02',
    mealSlot: 'lunch',
    custom,
    amount: 1,
    unit: 'serving',
    sourceKind: 'custom'
  })
  const saved = await call('food.savedMeals.create', { name: 'Smoothie lunch', entryIds: [entry.entry!.id] })
  const mealId = Object.values(saved)[0]!.id
  const mealPlan = [{ id: 'e2e', mealId, slot: 'lunch', days: [0, 1, 2, 3, 4, 5, 6] }]
  await call('food.me.update', { settings: { mealPlan } })

  const waiting = page.getByRole('button', { name: 'Eaten: log Smoothie lunch' })
  const skip = page.getByRole('button', { name: 'Skip Smoothie lunch on this day' })
  await openApp(page, '/#/food', waiting)
  await skip.click()
  await expect(waiting).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(waiting).toBeVisible()
  await skip.click()
  await expect(waiting).toHaveCount(0)

  // only that day: tomorrow still has it, and yesterday never shows it
  await page.getByRole('button', { name: 'Next day' }).click()
  await expect(waiting).toBeVisible()
  await page.getByRole('button', { name: 'Previous day' }).click()
  await expect(page.getByRole('region', { name: 'Lunch' })).toBeVisible()
  await expect(waiting).toHaveCount(0)
  await page.getByRole('button', { name: 'Previous day' }).click()
  await expect(page.locator('.food-daybar-d')).toHaveText(/Yesterday/)
  await expect(page.getByRole('region', { name: 'Lunch' })).toBeVisible()
  await expect(waiting).toHaveCount(0)

  // kept on the server, not only on this screen
  await openApp(page, '/#/food', page.getByRole('region', { name: 'Lunch' }))
  await expect(waiting).toHaveCount(0)

  await call('food.savedMeals.remove', { id: mealId })
  await call('food.diary.remove', { id: entry.entry!.id })
})
