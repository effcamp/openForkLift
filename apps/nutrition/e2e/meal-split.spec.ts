// Meal split: lunch shows its share of the day.
import { expect, test } from '@playwright/test'

test('split the day by meal', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `split-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Split' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  const d = new Date()
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  await page.request.put('/api/v1/me/targets', { data: { effectiveFrom: today, targets: { energy: 2000, protein: 120 } } })
  await page.goto('/settings/targets')
  await page.getByRole('switch', { name: 'Split the day by meal' }).click()
  await expect(page.getByText('Adds up to 100 %.')).toBeVisible()
  await page.request.post('/api/v1/diary/entries', { data: { date: today, mealSlot: 'lunch', custom: { name: 'Wrap', nutrients: { energy: 520 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
  await page.goto('/')
  await expect(page.locator('section[aria-label="Lunch"]')).toContainText('520 of 700 kcal')
  await expect(page.locator('section[aria-label="Dinner"]')).toContainText('600 kcal to spend')
})

test('the week so far', async ({ page }) => {
  // the browser lives on last week's Thursday, so Monday to Wednesday are always there to count
  // (on a real Monday or Tuesday this test used to skip itself)
  const now = new Date()
  const thursday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) - 7 + 3, 12)
  await page.clock.install({ time: thursday })
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `week-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Week' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  const iso = (n: number) => { const d = new Date(thursday.getFullYear(), thursday.getMonth(), thursday.getDate() + n, 12); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
  await page.request.put('/api/v1/me/targets', { data: { effectiveFrom: iso(-14), targets: { energy: 2000 } } })
  for (const n of [-3, -2, -1]) await page.request.post('/api/v1/diary/entries', { data: { date: iso(n), mealSlot: 'lunch', custom: { name: 'Day', nutrients: { energy: 1800 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'This week: 600 kcal under so far' })).toBeVisible()
})

test('macro presets fill the grams', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `preset-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Preset' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  await page.goto('/settings/targets')
  await page.getByLabel('Energy (kcal)').fill('2000')
  await page.getByRole('button', { name: /^Keto/ }).click()
  await expect(page.getByLabel('Protein (g)')).toHaveValue('125')
  await expect(page.getByLabel('Carbs (g)')).toHaveValue('25')
  await expect(page.getByLabel('Fat (g)')).toHaveValue('156')
})

test('quick entry with only macros counts their energy', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `macro-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Macro' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  await page.goto('/')
  await page.getByRole('button', { name: 'Track' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Food', exact: true }).click()
  await page.getByRole('button', { name: 'Quick' }).click()
  const sheet = page.getByRole('dialog').filter({ hasText: 'Quick entry' })
  await sheet.locator('#q-protein').fill('30')
  await sheet.locator('#q-carbohydrate').fill('40')
  await sheet.locator('#q-fat').fill('10')
  await expect(sheet.getByText('≈ 370 kcal from the macros')).toBeVisible()
  await sheet.getByRole('button', { name: 'Log', exact: true }).click()
  await expect(page.locator('section[aria-label]').filter({ hasText: 'Quick entry' }).first()).toContainText('370')
})
