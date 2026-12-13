// "What fits now" on Today: foods you eat, ranked for what is left, one tap to log.
import { expect, test } from '@playwright/test'

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

test('what fits now suggests your own foods and logs one in a tap', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `fits-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Fits' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  const today = iso(new Date())
  const yesterday = iso(new Date(Date.now() - 86400_000))
  await page.request.put('/api/v1/me/targets', { data: { effectiveFrom: yesterday, targets: { energy: 2500, protein: 180 } } })
  for (const q of ['oats rolled', 'banana']) {
    const food = (await (await page.request.get(`/api/v1/foods?q=${encodeURIComponent(q)}`)).json()).items[0]
    await page.request.post('/api/v1/diary/entries', { data: { date: yesterday, mealSlot: 'breakfast', foodId: food.id, amount: 80, unit: 'g' } })
  }
  await page.request.post('/api/v1/diary/entries', { data: { date: today, mealSlot: 'breakfast', custom: { name: 'Coffee', nutrients: { energy: 40, protein: 2 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
  await page.goto('/')
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'What fits now' }) })
  await expect(card).toBeVisible()
  await expect(card.getByText('178 g protein to go', { exact: false })).toBeVisible()
  await card.locator('.quick-add').first().click()
  await expect(page.getByRole('status').filter({ hasText: 'Logged' })).toBeVisible()
})
