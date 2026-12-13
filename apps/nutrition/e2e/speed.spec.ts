// Food Logging Speed Index: how many taps the everyday logs take, starting from Today. Typing is
// free (it is the food's name or a number you have to give anyway); every tap counts.
// Budgets: search one item ≤ 6, scan ≤ 4, quick entry ≤ 4, repeat yesterday ≤ 2.
import { expect, test, type Locator, type Page } from '@playwright/test'

test.describe.configure({ mode: 'serial' })

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
let page: Page
let taps = 0
const tap = async (l: Locator) => {
  taps++
  await l.click()
}
const start = async () => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible()
  taps = 0
}
const logged = (name: string | RegExp) => expect(page.getByRole('status').filter({ hasText: name }).first()).toBeVisible()

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage()
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `speed-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Speedy' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  const yesterday = iso(new Date(Date.now() - 86400_000))
  await page.request.post('/api/v1/diary/entries', { data: { date: yesterday, mealSlot: 'breakfast', custom: { name: 'Porridge', nutrients: { energy: 420 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
})
test.afterAll(async () => page.close())

test('search and log one food: ≤ 6 taps', async () => {
  await start()
  await tap(page.getByRole('button', { name: 'Track' }))
  await tap(page.getByRole('dialog').getByRole('button', { name: 'Food', exact: true }))
  await page.getByPlaceholder('Search foods and brands').fill('banana') // focused already
  await tap(page.locator('button.lrow', { hasText: 'Banana' }).first())
  await tap(page.getByRole('dialog').getByRole('button', { name: /^Log/ }))
  await logged(/Logged/)
  expect(taps).toBeLessThanOrEqual(6)
})

test('scan and log a product: ≤ 4 taps', async () => {
  await start()
  await tap(page.getByRole('button', { name: 'Track' }))
  await tap(page.getByRole('dialog').getByRole('button', { name: 'Scan', exact: true }))
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('heading', { name: 'Nutella' })).toBeVisible({ timeout: 30_000 })
  await tap(sheet.getByRole('button', { name: /^Log/ }))
  await logged(/Logged/)
  expect(taps).toBeLessThanOrEqual(4)
})

test('quick entry of a number off a menu: ≤ 4 taps', async () => {
  await start()
  await tap(page.getByRole('button', { name: 'Track' }))
  await tap(page.getByRole('dialog').getByRole('button', { name: 'Food', exact: true }))
  await tap(page.getByRole('button', { name: 'Quick' }))
  await page.keyboard.type('650') // the energy field has the focus
  await tap(page.getByRole('dialog').getByRole('button', { name: 'Log', exact: true }))
  await logged('Quick entry')
  expect(taps).toBeLessThanOrEqual(4)
})

test('repeat yesterday: ≤ 2 taps', async () => {
  await start()
  await tap(page.getByRole('button', { name: 'Track' }))
  await tap(page.getByRole('dialog').getByRole('button', { name: /Repeat yesterday/ }))
  await expect(page.getByRole('status').first()).toBeVisible()
  await expect(page.locator('section[aria-label="Breakfast"]').getByText('Porridge')).toBeVisible()
  expect(taps).toBeLessThanOrEqual(2)
})
