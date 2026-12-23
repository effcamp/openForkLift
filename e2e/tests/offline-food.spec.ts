// Food logged without a connection, against the real server (#505): it waits through a passing error
// and arrives exactly once; one whose answer was lost and that is then deleted is gone from the server
// too; and a change that waited on this device does not undo a newer one made on another.
import { expect, test, type Browser, type Page } from '@playwright/test'
import { PASSWORD, device, makeOwner, type Device } from '../device.ts'
import { openApp } from '../open-app.ts'
import { openMeals } from '../open-meal.ts'
import { rpcPath } from '../rpc.ts'

interface Entry {
  id: string
  name: string
  amount: number
}
const ADD = /\/api\/trpc\/food\.diary\.add/

const d = new Date()
const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** The entries of today with this name, as the server has them. */
async function onServer(page: Page, name: string): Promise<Entry[]> {
  const r = await page.request.get(rpcPath('food.diary.day'), { params: { input: JSON.stringify({ date: today }) } })
  expect(r.ok()).toBe(true)
  const day = (await r.json()) as { result: { data: { meals: { entries: Entry[] }[] } } }
  return day.result.data.meals.flatMap(m => m.entries).filter(e => e.name === name)
}
const openFood = (page: Page) => openApp(page, '/#/food', page.getByRole('heading', { name: 'Food', level: 1 }))

async function quickEntry(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'Add to the diary', exact: true }).click()
  await page.getByRole('button', { name: 'Quick entry', exact: true }).click()
  const sheet = page.getByRole('dialog').last()
  await sheet.getByRole('textbox', { name: 'Name' }).fill(name)
  await sheet
    .getByRole('spinbutton', { name: 'kcal' })
    .or(sheet.getByRole('textbox', { name: 'kcal' }))
    .first()
    .fill('123')
  await sheet.getByRole('button', { name: 'Log', exact: true }).click()
}
const waiting = (page: Page) => page.getByText('Waiting to send: ', { exact: false })

async function start(browser: Browser, baseURL: string | undefined): Promise<Device> {
  const a = await device(browser, baseURL)
  await openFood(a.page)
  return a
}

test.beforeEach(({ request, baseURL }) => makeOwner(request, baseURL))

test('waits through a passing error of the server and arrives once', async ({ browser, baseURL }) => {
  const { page, offline, online } = await start(browser, baseURL)
  const name = `Offline ${Date.now()}`
  await offline()
  await quickEntry(page, name)
  await expect(waiting(page)).toBeVisible()

  // back, but the first try meets a fault of the server's
  let failed = 0
  await page.route(ADD, async r => {
    if (failed++) return r.fallback()
    const error = { message: 'server error', code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500 } }
    await r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify([{ error }]) })
  })
  await online()
  await expect.poll(() => failed).toBe(1)
  await expect(waiting(page)).toBeVisible()
  expect(await onServer(page, name)).toEqual([])

  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(waiting(page)).toHaveCount(0)
  await openMeals(page)
  await expect(page.getByRole('button', { name })).toHaveCount(1)
  expect(await onServer(page, name)).toHaveLength(1)
})

test('one deleted after its answer was lost does not come back', async ({ browser, baseURL }) => {
  const { page, online } = await start(browser, baseURL)
  const name = `Lost ${Date.now()}`
  // The server saves it, then the connection is gone: no answer, and nothing after it.
  await page.route(/\/api\//, async r => {
    if (ADD.test(r.request().url())) await r.fetch()
    await r.abort()
  })
  await quickEntry(page, name)
  await expect(waiting(page)).toBeVisible()
  expect(await onServer(page, name)).toHaveLength(1)
  await openMeals(page)
  await page.getByRole('button', { name }).click()
  await page.getByRole('dialog').last().getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('button', { name })).toHaveCount(0)

  await online()
  await expect.poll(() => onServer(page, name)).toEqual([])
  await openFood(page)
  await openMeals(page)
  await expect(page.getByRole('button', { name })).toHaveCount(0)
})

test('a change that waited does not undo a newer one from another device', async ({ browser, baseURL }) => {
  const { page, offline, online } = await start(browser, baseURL)
  const name = `Changed ${Date.now()}`
  await quickEntry(page, name)
  await expect.poll(() => onServer(page, name)).toHaveLength(1)
  await openMeals(page)

  const change = async (amount: string) => {
    await page.getByRole('button', { name }).click()
    const sheet = page.getByRole('dialog').last()
    await sheet.getByLabel('Amount', { exact: true }).fill(amount)
    await sheet.getByRole('button', { name: 'Save', exact: true }).click()
  }
  const amount = async () => (await onServer(page, name))[0]?.amount
  await offline()
  await change('2')
  await expect(waiting(page)).toBeVisible()
  // the other device, a moment later
  const id = (await onServer(page, name))[0]?.id
  const headers = { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' }
  const other = await page.request.post(rpcPath('food.diary.update'), { headers, data: { id, amount: 3 } })
  expect(other.ok()).toBe(true)
  await online()
  await expect(waiting(page)).toHaveCount(0)
  expect(await amount()).toBe(3)

  // and one made after it still counts
  await offline()
  await change('4')
  await expect(waiting(page)).toBeVisible()
  await online()
  await expect.poll(amount).toBe(4)
})

test('signed out while it waits, it is asked about and goes at the next sign-in', async ({ browser, baseURL }) => {
  const { page, offline, online } = await start(browser, baseURL)
  const name = `Signed out ${Date.now()}`
  await offline()
  await quickEntry(page, name)
  await expect(waiting(page)).toBeVisible()

  await page.goto('/#/settings/account')
  await expect(page.getByText(/1 change/).first()).toBeVisible()
  await expect(page.getByText('All synced')).toHaveCount(0)
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out', exact: true }).click()
  await page.getByRole('button', { name: 'Sign out anyway' }).click()
  const signIn = page.getByRole('button', { name: 'Sign in', exact: true })
  await expect(signIn).toBeVisible()

  await online()
  await signIn.click()
  const sheet = page.getByRole('dialog', { name: 'Sign in' })
  await sheet.getByRole('textbox', { name: 'Password' }).fill(PASSWORD)
  await sheet.getByRole('button', { name: 'Sign in' }).click()
  await expect.poll(() => onServer(page, name)).toHaveLength(1)
  await page.goto('/#/settings/account')
  await expect(page.getByText('All synced')).toBeVisible()
})
