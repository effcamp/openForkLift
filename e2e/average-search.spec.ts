// "My average dinner" for a meal that was not tracked, the search field in Settings, and the
// yearly cost hint beside a paid AI provider.
import { expect, test } from '@playwright/test'

const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10)

test('search in settings, and the cost of a paid AI provider', async ({ page }) => {
  // the first account of a fresh server is its admin; later in the run it is an ordinary one
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `set-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Seeker' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  await page.goto('/settings')
  const search = page.getByRole('searchbox', { name: 'Search settings' })
  await search.fill('quiet')
  await expect(page.getByRole('link', { name: /Quiet hours/ })).toBeVisible()
  await page.screenshot({ path: 'e2e/.tmp/shots/settings-search.png' })
  await search.fill('zzzz')
  await expect(page.getByText('Nothing found for “zzzz”.')).toBeVisible()
  await search.fill('accent')
  await page.getByRole('link', { name: /Accent colour/ }).click()
  await expect(page).toHaveURL(/\/settings\/look$/)

  const me = await (await page.request.get('/api/v1/me')).json()
  test.skip((me.user ?? me).role !== 'admin', 'the provider form is the admin\'s')
  await page.goto('/settings/photos')
  await expect(page.getByText(/In our test with 60 weighed meals/)).toBeVisible()
  await page.screenshot({ path: 'e2e/.tmp/shots/ai-accuracy.png' })
  await page.getByRole('radio', { name: 'Claude', exact: true }).click()
  await expect(page.getByText('About 35 US dollars a year at 4 photos a day.')).toBeVisible()
  await page.getByRole('button', { name: 'Haiku 5.5' }).click()
  await expect(page.getByText('Under 1 US dollar a year at 4 photos a day.')).toBeVisible()
  await page.screenshot({ path: 'e2e/.tmp/shots/ai-cost.png', fullPage: true })
})

test('log my average dinner, from a usual share first and from my own days later', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `avg-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Forgetful' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  await page.goto('/add?meal=dinner')
  await page.getByRole('button', { name: 'Average' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByText(/Not enough logged days yet/)).toBeVisible()
  await expect(sheet.getByText('600 kcal')).toBeVisible()
  await page.screenshot({ path: 'e2e/.tmp/shots/average-typical.png' })
  await page.keyboard.press('Escape')

  for (const [back, energy] of [[2, 500], [3, 700], [5, 900]] as const)
    expect((await page.request.post('/api/v1/diary/entries', { data: { date: day(back), mealSlot: 'dinner', custom: { name: 'Dinner', nutrients: { energy, protein: 30 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })).status()).toBe(201)
  await page.goto('/add?meal=dinner')
  await page.getByRole('button', { name: 'Average' }).click()
  await expect(sheet.getByText(/average of the last 3 days/)).toBeVisible()
  await expect(sheet.getByText('700 kcal')).toBeVisible()
  await page.screenshot({ path: 'e2e/.tmp/shots/average-own.png' })
  await sheet.getByRole('button', { name: 'Log', exact: true }).click()
  await expect(page.locator('section[aria-label="Dinner"]').getByText('My average: Dinner')).toBeVisible()
})
