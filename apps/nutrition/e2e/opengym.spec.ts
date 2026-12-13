// openGym and openNutrition together (against e2e/mock-opengym.mjs): pair with a code, then Today shows
// the session with its rough cost and the protein meals, and the check-in puts the slipping bench
// next to the cut with a one-tap slower pace.
import { expect, test } from '@playwright/test'

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const daysAgo = (n: number) => iso(new Date(Date.now() - n * 86400_000))

test('pair openGym, see training on Today and strength in the check-in', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `og-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Mara' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true, profile: { goal: 'lose', pace: 'normal', sex: 'female', birthYear: 1994, heightCm: 170, everyday: 'mixed', trainingDays: 4 } } } })
  await page.request.put('/api/v1/me/targets', { data: { effectiveFrom: daysAgo(60), targets: { energy: 2000, protein: 140, fat: 70, carbohydrate: 200 } } })
  for (let n = 35; n >= 1; n--) {
    if (n % 6) await page.request.post('/api/v1/diary/entries', { data: { date: daysAgo(n), mealSlot: 'lunch', custom: { name: 'Meal prep', nutrients: { energy: 1900, protein: 140 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
  }
  // today: one protein-rich breakfast, one light lunch
  await page.request.post('/api/v1/diary/entries', { data: { date: daysAgo(0), mealSlot: 'breakfast', custom: { name: 'Skyr bowl', nutrients: { energy: 420, protein: 38 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
  await page.request.post('/api/v1/diary/entries', { data: { date: daysAgo(0), mealSlot: 'lunch', custom: { name: 'Salad', nutrients: { energy: 300, protein: 9 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })

  await page.goto('/settings/data')
  await page.getByLabel('openGym address').fill(`http://localhost:${process.env.MOCK_OPENGYM_PORT ?? 3298}`)
  await page.getByLabel('Pairing code').fill('GYM12345')
  await page.getByRole('button', { name: 'Connect openGym' }).click()
  await expect(page.getByText(/Connected as Mara/)).toBeVisible()

  await page.goto('/')
  const chip = page.locator('.train-chip.done', { hasText: 'min' })
  await expect(chip).toContainText('62 min')
  await expect(chip).toContainText(/about \d+ kcal/)
  const meals = page.getByRole('group', { name: /Protein meals: 1 of 4/ })
  await expect(meals).toBeVisible()
  await expect(meals).toContainText('soon after training')

  await page.goto('/checkin')
  await expect(page.getByText('Strength on this diet')).toBeVisible()
  await expect(page.locator('.lrow', { hasText: 'Bench press' })).toContainText('−')
  await expect(page.getByText('Training in openGym')).toBeVisible()
  await expect(page.getByText(/slipping on this cut/)).toBeVisible()
  await page.getByRole('button', { name: /^Slower pace/ }).click()
  await expect(page.getByRole('button', { name: /^Slower pace/ })).toHaveCount(0)
})
