// Basics a screen reader relies on: a title per screen, one heading, landmarks, also on the 404.
import { expect, test } from '@playwright/test'

test('every screen has its own title, and the 404 has a heading and a main landmark', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `a11y-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Ally' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  for (const [path, title] of [['/stats', 'Stats'], ['/supplements', 'Supplements'], ['/settings', 'Settings'], ['/about', 'About openNutrition']]) {
    await page.goto(path)
    await expect(page).toHaveTitle(`${title} · openNutrition`)
    await expect(page.locator('h1')).toHaveCount(1)
  }
  // client-side navigation updates it too
  await page.goto('/stats')
  await page.getByRole('navigation').getByRole('link', { name: 'Foods' }).click()
  await expect(page).toHaveTitle('Foods · openNutrition')

  await page.goto('/no-such-screen')
  await expect(page.getByRole('main')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
})

test('the keyboard stays inside an open sheet and Escape closes it', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `keys-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Keys' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  await page.goto('/')
  await page.getByRole('button', { name: 'Track' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet).toBeVisible()
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press(key)
      expect(await page.evaluate(() => !!document.activeElement?.closest('[role=dialog]')), `${key} ${i}`).toBe(true)
    }
  }
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Track' })).toBeFocused()
})
