// Describe a meal in your own words and log it all. The e2e server runs the mock AI provider, so
// this is the AI flow: the model's foods, the catalogue's numbers where it has the food, the
// model's estimate where it has not. (The plain search without AI: tests/integration/describe.test.ts.)
import { expect, test } from '@playwright/test'

test('describe your meal, let the AI work it out, and log it', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `desc-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Talker' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  await page.goto('/add?meal=breakfast')
  await page.getByRole('button', { name: 'Describe' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel('Describe your meal').fill('a bowl of porridge and one of those pink smoothie bowls')
  await sheet.getByRole('button', { name: 'Work it out' }).click()
  const found = sheet.getByRole('region', { name: 'What we found' })
  await expect(found.getByRole('checkbox')).toHaveCount(2)
  await expect(found.getByText('AI estimate, not in the food database')).toBeVisible()
  await page.screenshot({ path: 'e2e/.tmp/shots/describe-ai.png' })
  await sheet.getByRole('button', { name: /^Log 2/ }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Logged 2 foods' })).toBeVisible()
  await expect(page.locator('section[aria-label="Breakfast"] .swrow')).toHaveCount(2)
  await expect(page.locator('section[aria-label="Breakfast"]').getByText('Smoothie bowl')).toBeVisible()
})
