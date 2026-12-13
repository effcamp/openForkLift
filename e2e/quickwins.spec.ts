// The small fixes from the 2026-10-15 review (B1 to B15), checked where they show: in the browser.
import { expect, test, type Page } from '@playwright/test'

test.describe.configure({ mode: 'serial' })

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const today = iso(new Date())
const daysAgo = (n: number) => iso(new Date(Date.now() - n * 86400_000))
let page: Page

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage()
})
test.afterAll(async () => page.close())

test('B8: a new account lands in the setup survey without a Today flash', async () => {
  await page.goto('/register')
  await page.getByLabel('Your name').fill('Quick Wins')
  await page.getByLabel('Email').fill(`qw-${Date.now()}@example.test`)
  await page.getByRole('button', { name: 'Use a password instead' }).click()
  await page.getByLabel('Password').fill('correct horse battery staple')
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
  await expect(page).toHaveURL(/\/welcome/)
  // the server answers / with the survey itself, before any app screen is rendered
  const r = await page.request.get('/', { maxRedirects: 0 })
  expect(r.status()).toBe(307)
  expect(r.headers()['location']).toMatch(/\/welcome$/)
  await page.getByRole('button', { name: 'Skip' }).click()
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible()
  expect((await page.request.get('/', { maxRedirects: 0 })).status()).toBe(200)
})

test('B1: 20 days logged and today still empty is a streak of 20, not 0', async () => {
  await page.request.put('/api/v1/me/targets', { data: { effectiveFrom: daysAgo(40), targets: { energy: 2600, protein: 170, carbohydrate: 300, fat: 80 } } })
  for (let i = 1; i <= 20; i++)
    await page.request.post('/api/v1/diary/entries', { data: { date: daysAgo(i), mealSlot: 'lunch', custom: { name: 'Bowl', nutrients: { energy: 2300 + (i % 5) * 50, protein: 150 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
  await page.goto('/stats')
  await expect(page.locator('.tile', { hasText: 'In a row' })).toContainText('20 days')
})

test('B15: a four-digit energy target is never cut off', async () => {
  await page.request.post('/api/v1/diary/entries', { data: { date: today, mealSlot: 'breakfast', custom: { name: 'Big breakfast', nutrients: { energy: 1633, protein: 80 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
  await page.goto('/')
  const v = page.locator('.ov-stat').first().locator('.ov-v')
  await expect(v).toContainText('1,633')
  await expect(v).toContainText('/2,600')
  const cut = await v.locator('span').evaluateAll((els) => els.some((e) => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > (e.closest('.ov-stat') as HTMLElement).getBoundingClientRect().right + 1))
  expect(cut).toBe(false)
})

test('B2 B3: a dashed today and whole month names on Stats', async () => {
  await page.goto('/stats')
  // today is half eaten: drawn as an open dot on a dashed tail, not a cliff
  await page.getByRole('radio', { name: '1M' }).click()
  const chart = page.getByRole('img', { name: 'Calories' })
  await expect(chart.locator('.lc-open')).toHaveCount(1)
  await expect(chart.locator('.lc-open-dot')).toHaveCount(1)
  // every month label that shows is whole, none cut at the left edge
  const clipped = await page.locator('.hm-wrap').evaluate((wrap) => {
    const left = wrap.getBoundingClientRect().left
    return [...wrap.querySelectorAll<HTMLElement>('.hm-months span')].filter((s) => s.textContent && getComputedStyle(s).visibility !== 'hidden' && s.getBoundingClientRect().left < left - 0.5).length
  })
  expect(clipped).toBe(0)
})

test('B11: never more than one tip on a screen', async () => {
  for (const path of ['/', '/add?meal=lunch', '/supplements']) {
    await page.goto(path)
    await page.waitForTimeout(400)
    expect(await page.locator('.tip').count()).toBeLessThanOrEqual(1)
  }
})

test('B12: the data page offers CSV next to JSON', async () => {
  await page.goto('/settings/data')
  const link = page.getByRole('link', { name: /Food diary as CSV/ })
  await expect(link).toHaveAttribute('href', '/api/v1/me/export?format=csv&kind=diary')
  const csv = await (await page.request.get('/api/v1/me/export?format=csv&kind=diary')).text()
  expect(csv).toContain('Big breakfast')
})
