// The weekly check-in: six weeks of eating 2000 kcal while losing 0.7 kg a week means you burn more
// than the starting guess. Today nudges, the check-in explains, accepting changes the targets.
import { expect, test } from '@playwright/test'

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const daysAgo = (n: number) => iso(new Date(Date.now() - n * 86400_000))

test('expenditure from your own data, then accept the new targets', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `ci-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Cutter' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, profile: { goal: 'lose', pace: 'normal', sex: 'male', birthYear: 1996, heightCm: 180, everyday: 'sitting', trainingDays: 4 } } } })
  await page.request.put('/api/v1/me/targets', { data: { effectiveFrom: daysAgo(60), targets: { energy: 2000, protein: 170, fat: 70, carbohydrate: 180 } } })
  for (let n = 42; n >= 1; n--) {
    if (n % 5) await page.request.post('/api/v1/diary/entries', { data: { date: daysAgo(n), mealSlot: 'lunch', custom: { name: 'Meal prep', nutrients: { energy: 2000, protein: 170 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
    if (n % 2 === 0) await page.request.post('/api/v1/body-weights', { data: { date: daysAgo(n), weightKg: 90 - (42 - n) * 0.1 } })
  }
  await page.goto('/')
  await page.getByRole('link', { name: 'Your weekly check-in is ready' }).click()
  await expect(page.getByRole('heading', { name: 'Weekly check-in' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'What you burn' })).toBeVisible()
  await expect(page.getByText('You ate on average')).toBeVisible()
  await expect(page.locator('.lrow', { hasText: 'You ate on average' })).toContainText('2,000')
  await page.getByRole('button', { name: 'Use these targets' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'New targets saved' })).toBeVisible()
  await expect(page.locator('.lrow', { hasText: 'Accepted' })).toBeVisible()
  await page.goto('/')
  await expect(page.locator('.ov-stat').first()).not.toContainText('/2,000')
  await expect(page.getByRole('link', { name: 'Your weekly check-in is ready' })).toHaveCount(0)
})
