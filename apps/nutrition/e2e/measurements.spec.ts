// Tape measurements on Stats: log several at once, see the change, the ratio and the tape estimate.
import { expect, test } from '@playwright/test'

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

test('measure waist, neck and hips, then see what changed', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `tape-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Tape' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, profile: { goal: 'lose', sex: 'female', birthYear: 1994, heightCm: 165, everyday: 'mixed', trainingDays: 3 } } } })
  await page.request.post('/api/v1/measurements', { data: { date: iso(new Date(Date.now() - 14 * 86400_000)), kind: 'waist', value: 75 } })
  await page.goto('/stats')
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Measurements' }) })
  await card.getByRole('button', { name: 'Measure' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('textbox', { name: 'Waist' }).fill('72')
  await sheet.getByRole('textbox', { name: 'Neck' }).fill('32')
  await sheet.getByRole('textbox', { name: 'Hips' }).fill('98')
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(card.getByRole('button', { name: /Waist.*−3 cm since/ })).toBeVisible()
  await expect(card.getByText('Waist to height')).toBeVisible()
  await expect(card.getByText('0.44')).toBeVisible()
  await expect(card.getByText('Body fat, tape estimate')).toBeVisible()
  await card.getByRole('button', { name: /Waist/ }).click()
  await expect(page.getByRole('dialog').getByText('72 cm')).toBeVisible()
})
