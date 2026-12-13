// The nutrient report: what is covered, what runs low, and what we cannot judge.
import { expect, test } from '@playwright/test'

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

test('vitamins and minerals from Stats', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `nutr-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Iron' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, profile: { goal: 'maintain', sex: 'female', birthYear: 1995, heightCm: 168, everyday: 'mixed', trainingDays: 3 } } } })
  const yesterday = iso(new Date(Date.now() - 86400_000))
  await page.request.post('/api/v1/diary/entries', { data: { date: yesterday, mealSlot: 'lunch', custom: { name: 'Pasta', nutrients: { energy: 1800, iron: 5, vitamin_c: 100 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
  await page.goto('/stats')
  await page.getByRole('link', { name: /Vitamins and minerals/ }).click()
  await expect(page.getByRole('heading', { name: 'Vitamins and minerals' })).toBeVisible()
  const low = page.locator('section', { hasText: 'Running low' })
  await expect(low.getByText('Iron')).toBeVisible()
  await expect(page.locator('section', { hasText: 'Covered' }).getByText('Vitamin C')).toBeVisible()
  await expect(page.locator('section', { hasText: 'Not enough data' }).getByText('Calcium')).toBeVisible()
  await low.getByRole('button', { name: /Iron/ }).click()
  await expect(low.getByText('Reference 18 mg a day')).toBeVisible()
  await low.getByRole('link', { name: 'Where to get more Iron' }).click()
  await expect(page.getByRole('heading', { name: 'Iron: good sources' })).toBeVisible()
  const mine = page.locator('section', { hasText: 'Already on your plate' })
  await expect(mine.getByText('Pasta')).toBeVisible()
  await expect(mine.getByText('28 %')).toBeVisible()
})
