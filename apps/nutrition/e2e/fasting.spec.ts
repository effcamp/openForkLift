// The fasting timer: turned on in Settings, started and ended on Today.
import { expect, test } from '@playwright/test'

test('fasting timer: start, see it run, end', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `fast-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Faster' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, fasting: { enabled: true, goalHours: 16, startedAt: new Date(Date.now() - 5 * 3600_000).toISOString(), past: [] } } } })
  await page.goto('/')
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Fasting' }) })
  await expect(card.getByText(/^5:0\d$/)).toBeVisible()
  await expect(card.getByText('of 16 h')).toBeVisible()
  await card.getByRole('button', { name: 'End fast' }).click()
  await expect(card.getByText(/Last fast: 5:0\d h/)).toBeVisible()
  await expect(card.getByRole('button', { name: 'Start fast' })).toBeVisible()
})
