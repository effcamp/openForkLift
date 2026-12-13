// Switching from MyFitnessPal: pick the export, see what comes over, import, undo.
import { expect, test } from '@playwright/test'

const MFP = `Date,Meal,Calories,Fat (g),Carbohydrates (g),Protein (g),Fiber,Sugar,Sodium (mg)
2026-09-01,Breakfast,520,18,58,32,7,12,640
2026-09-01,Lunch,"1,040",35,110,62,9,8,1200
2026-09-02,Dinner,880,30,90,55,8,6,980
`

test('import a MyFitnessPal export and take it back', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `imp-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Switcher' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  await page.goto('/settings')
  await page.getByRole('link', { name: /Import from another app/ }).click()
  await page.getByLabel('Choose CSV files').setInputFiles({ name: 'Nutrition-Summary.csv', mimeType: 'text/csv', buffer: Buffer.from(MFP) })
  await expect(page.getByRole('heading', { name: 'Looks like MyFitnessPal' })).toBeVisible()
  await expect(page.getByText('3 entries over 2 days')).toBeVisible()
  await page.getByRole('button', { name: 'Import 3 rows' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Imported 3 entries' })).toBeVisible()
  const day = await (await page.request.get('/api/v1/diary/2026-09-01')).json()
  expect(day.totals.food.totals.energy).toBe(1560)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Gone again: 3 entries' })).toBeVisible()
  await expect(page.getByText('Undone')).toBeVisible()
})
