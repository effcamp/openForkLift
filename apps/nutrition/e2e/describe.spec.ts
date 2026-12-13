// Describe a meal in your own words and log it all: the plain catalogue search, line by line
// (no AI; tests/integration/describe.test.ts covers the parsing).
import { expect, test } from '@playwright/test'

test('describe your meal, check what was found, and log it', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `desc-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Talker' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  await page.goto('/add?meal=breakfast')
  await page.getByRole('button', { name: 'Describe' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel('Describe your meal').fill('2 eggs and a banana')
  await sheet.getByRole('button', { name: 'Find the foods' }).click()
  const found = sheet.getByRole('region', { name: 'What we found' })
  await expect(found.getByRole('checkbox')).toHaveCount(2)
  await page.screenshot({ path: 'e2e/.tmp/shots/describe.png' })
  await sheet.getByRole('button', { name: /^Log 2/ }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Logged 2 foods' })).toBeVisible()
  await expect(page.locator('section[aria-label="Breakfast"] .swrow')).toHaveCount(2)
})
