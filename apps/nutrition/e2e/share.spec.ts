// A coach link: created in Settings, opened in a fresh browser without an account.
import { expect, test } from '@playwright/test'

test('share with a coach, read-only', async ({ page, browser }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `coach-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Lifter Lou' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  const d = new Date()
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  await page.request.post('/api/v1/diary/entries', { data: { date: today, mealSlot: 'lunch', custom: { name: 'Steak and potatoes', nutrients: { energy: 900, protein: 60 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
  await page.goto('/settings/data')
  await page.getByRole('button', { name: 'Create a coach link' }).click()
  const link = await page.getByLabel('Share with a coach').inputValue()
  expect(link).toMatch(/\/share#on_/)
  const coach = await browser.newPage()
  let calls = 0
  coach.on('request', (req) => {
    if (req.url().includes('/api/v1/share')) calls++
  })
  await coach.goto(link)
  await expect(coach.getByRole('heading', { name: "Lifter's progress" })).toBeVisible()
  await coach.locator('button.lrow', { hasText: /900/ }).click()
  await expect(coach.getByText('Steak and potatoes')).toBeVisible()
  await coach.waitForTimeout(1500)
  expect(calls).toBe(1) // loads once, no request loop
  await coach.close()
})
