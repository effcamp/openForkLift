// The pantry against the real server: shopping goes in by its barcodes, one nobody knows is kept and
// filled in from there, a snack is logged from it and used up, and an ingredient is picked from it. The
// app's scanner that stays open can only be shown on a phone (e2e/README.md); here codes are typed.
import { expect, test, type Page } from '@playwright/test'
import { device, makeOwner } from '../device.ts'
import { openApp } from '../open-app.ts'
import { rpcPath } from '../rpc.ts'

/** A made-up barcode of its own for each test: 13 digits with the right last one. */
function barcode(): string {
  const body = '29' + String(Date.now()).slice(-9) + Math.floor(Math.random() * 10)
  const sum = Array.from(body, Number).reduce((s, n, i) => s + n * (i % 2 ? 3 : 1), 0)
  return body + ((10 - (sum % 10)) % 10)
}
async function addFood(page: Page, name: string, code: string) {
  const r = await page.request.post(rpcPath('food.foods.create'), {
    headers: { Origin: new URL(page.url()).origin, 'Sec-Fetch-Site': 'same-origin' },
    data: {
      name,
      barcode: code,
      basisUnit: 'g',
      nutrients: { energy: 460, protein: 6 },
      servings: [{ label: '3 cookies', quantity: 30, unit: 'g' }]
    }
  })
  expect(r.ok(), await r.text()).toBe(true)
}
interface Item {
  barcode: string | null
  usedUpAt: string | null
  food: { name: string } | null
}
async function onServer(page: Page, code: string): Promise<Item[]> {
  const r = await page.request.get(rpcPath('food.pantry.list'))
  expect(r.ok()).toBe(true)
  return ((await r.json()) as { result: { data: { items: Item[] } } }).result.data.items.filter(i => i.barcode === code)
}
const openPantry = (page: Page) =>
  openApp(page, '/#/food/foods?view=pantry', page.getByRole('button', { name: 'Put away', exact: true }))
const say = (page: Page) => page.locator('#toast')
async function type(page: Page, code: string) {
  await page.getByRole('button', { name: 'Put away', exact: true }).click()
  await page.getByRole('textbox', { name: 'Type the barcode' }).fill(code)
  await page.getByRole('button', { name: 'Look up' }).click()
}

test.beforeEach(({ request, baseURL }) => makeOwner(request, baseURL))

test('a snack is put away, logged from the pantry, used up and put back', async ({ browser, baseURL }) => {
  const { page } = await device(browser, baseURL)
  const code = barcode()
  const name = `Cookies ${code}`
  await openPantry(page)
  await addFood(page, name, code)
  await type(page, code)
  await page.getByRole('button', { name: 'Add to pantry', exact: true }).click()
  await expect(say(page)).toContainText(`Put away ${name}`)
  // it says so at once, and sends it a moment later
  await expect.poll(() => onServer(page, code)).toHaveLength(1)

  // one tap, at the serving on its label; it is still at home
  await page.getByRole('button', { name: `Log ${name}, 1 × 3 cookies` }).click()
  await expect(say(page)).toContainText(`Logged ${name}`)
  expect(await onServer(page, code)).toMatchObject([{ usedUpAt: null }])
  await say(page).getByRole('button', { name: 'Used up' }).click()
  await expect.poll(async () => (await onServer(page, code))[0]?.usedUpAt).toBeTruthy()

  await page.getByText(/^Used up \(/).click()
  await page.getByRole('button', { name: `Put ${name} back in the pantry` }).click()
  await expect.poll(async () => (await onServer(page, code))[0]?.usedUpAt).toBeNull()
})

test('a barcode nobody knows is kept, filled in later, and picked for a recipe', async ({ browser, baseURL }) => {
  const { page } = await device(browser, baseURL)
  const code = barcode()
  const name = `Corner shop tea ${code}`
  await openPantry(page)
  await type(page, code)
  await page.getByRole('button', { name: 'Keep it, fill it in later' }).click()
  const row = page.getByRole('button', { name: `${code} · Tap to fill it in` })
  await row.click()
  await page.getByRole('button', { name: 'Add this product' }).click()
  await page.getByLabel('Name', { exact: true }).fill(name)
  await page.getByLabel('Energy', { exact: true }).fill('2')
  await page.getByRole('button', { name: 'Add to your foods' }).click()
  await expect(page.getByRole('button', { name: `Log ${name}` })).toBeVisible()
  await expect(row).toHaveCount(0)
  expect(await onServer(page, code)).toMatchObject([{ food: { name } }])

  await openApp(page, '/#/food/recipes/new', page.getByRole('heading', { name: 'New recipe' }))
  await page
    .getByRole('button', { name: /ingredient/i })
    .first()
    .click()
  const picker = page.getByRole('dialog').last()
  await picker.getByRole('button', { name: 'Pantry', exact: true }).click()
  await picker.getByRole('button', { name }).click()
  await expect(page.getByRole('main').or(page.locator('#root'))).toContainText(name)
})

test('what goes in without a connection says so, and arrives once', async ({ browser, baseURL }) => {
  const { page, offline, online } = await device(browser, baseURL)
  const code = barcode()
  const name = `Offline cookies ${code}`
  await openPantry(page)
  await addFood(page, name, code)
  // its sheet, opened while there is a connection
  await page.getByRole('textbox', { name: 'Search foods' }).fill(name)
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).click()
  await offline()
  const sheet = page.getByRole('dialog').last()
  await sheet.getByRole('button', { name: 'Add to pantry' }).click()
  await expect(sheet.getByRole('button', { name: 'Used up' })).toBeVisible()
  expect(await onServer(page, code)).toEqual([])
  await online()
  await expect.poll(() => onServer(page, code)).toHaveLength(1)
})
