// A food's own page against the real server: a note and a picture on a food, made small on the way, and
// "Correct it", which makes one's own version that a barcode then finds, with the label's photo kept.
import { expect, test, type Browser, type Page } from '@playwright/test'
import { device, makeOwner } from '../device.ts'
import { openApp } from '../open-app.ts'
import { rpcPath } from '../rpc.ts'

interface Details {
  note: string | null
  pictures: {
    hash: string
    size: number
    width: number
    height: number
    poster: { hash: string; size: number } | null
  }[]
}
async function ask<T>(page: Page, path: string, input: object): Promise<T> {
  const r = await page.request.get(`${rpcPath('food.' + path)}&input=${encodeURIComponent(JSON.stringify(input))}`)
  expect(r.ok(), await r.text()).toBe(true)
  return ((await r.json()) as { result: { data: T } }).result.data
}
async function addFood(page: Page, name: string): Promise<string> {
  const r = await page.request.post(rpcPath('food.foods.create'), {
    headers: { Origin: new URL(page.url()).origin, 'Sec-Fetch-Site': 'same-origin' },
    data: {
      name,
      basisUnit: 'g',
      nutrients: { energy: 460 },
      servings: [{ label: '3 cookies', quantity: 30, unit: 'g' }]
    }
  })
  expect(r.ok(), await r.text()).toBe(true)
  return ((await r.json()) as { result: { data: { food: { id: string } } } }).result.data.food.id
}
/** A photo far larger than what is kept. */
async function photo(browser: Browser): Promise<Buffer> {
  const studio = await browser.newPage({ viewport: { width: 1000, height: 750 }, deviceScaleFactor: 4 })
  await studio.setContent('<body style="background:#a63;font:90px sans-serif">Oat cookies<br>12 pieces')
  const jpeg = await studio.screenshot({ type: 'jpeg', quality: 90 })
  await studio.close()
  return jpeg
}

test.beforeEach(({ request, baseURL }) => makeOwner(request, baseURL))

test('a note and a picture stay with a food, the picture small', async ({ browser, baseURL }) => {
  const { page } = await device(browser, baseURL)
  await openApp(page, '/#/food/foods', page.getByRole('textbox', { name: 'Search foods' }))
  const name = `Tin of cookies ${Date.now()}`
  const id = await addFood(page, name)
  await page.getByRole('textbox', { name: 'Search foods' }).fill(name)
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).click()
  await page.getByRole('button', { name: /^Details/ }).click()
  await expect(page.getByText('3 cookies (30 g)')).toBeVisible()

  await page.getByLabel('Note', { exact: true }).fill('In the blue tin')
  await page.getByRole('button', { name: 'Save note' }).click()
  const [gallery] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'From gallery' }).click()
  ])
  await gallery.setFiles({ name: 'front.jpg', mimeType: 'image/jpeg', buffer: await photo(browser) })
  await expect.poll(async () => (await ask<Details>(page, 'foods.details', { id })).pictures.length).toBe(1)
  const { note, pictures } = await ask<Details>(page, 'foods.details', { id })
  expect(note).toBe('In the blue tin')
  expect(pictures[0]).toMatchObject({ width: 1600, height: 1200 })
  expect(pictures[0]?.size).toBeLessThan(400_000)
  expect((await page.request.get(`/api/media/${pictures[0]?.poster?.hash}`)).ok()).toBe(true)

  await page.getByRole('button', { name: 'Picture 1 of 1', exact: true }).click()
  const picture = page.getByRole('img', { name })
  const whole = (await picture.boundingBox())?.width ?? 0
  await page.getByRole('button', { name: 'Look closer' }).click()
  await expect.poll(async () => (await picture.boundingBox())?.width).toBeGreaterThan(whole * 2)
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await page.getByRole('button', { name: 'Remove', exact: true }).last().click()
  await expect.poll(async () => (await ask<Details>(page, 'foods.details', { id })).pictures).toEqual([])
  await expect(page.getByLabel('Note', { exact: true })).toHaveValue('In the blue tin')
})

test('a catalogue food put right is one’s own version, with the photo of its label, until that is deleted', async ({
  browser,
  baseURL
}) => {
  test.setTimeout(90_000)
  const { page } = await device(browser, baseURL)
  await openApp(page, '/#/food/foods', page.getByRole('textbox', { name: 'Search foods' }))
  // one no other spec looks for
  const search = { q: 'gooseberries raw', page: 1, pageSize: 5 }
  const found = () => ask<{ items: { id: string; name: string; source: string }[] }>(page, 'foods.search', search)
  const original = (await found()).items[0]
  if (!original) throw new Error('no such food in the catalogue')
  await openApp(page, `/#/food/details/${original.id}`, page.getByRole('button', { name: 'Correct it' }))
  await page.getByRole('button', { name: 'Correct it' }).click()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(original.name)
  const [gallery] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Choose from gallery' }).click()
  ])
  await gallery.setFiles({ name: 'label.jpg', mimeType: 'image/jpeg', buffer: await photo(browser) })
  await expect(page.getByText(/^No nutrition table found/)).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('switch', { name: 'Keep this photo with the food' })).toBeChecked()
  await page.getByLabel('Name', { exact: true }).fill('Gooseberries from the garden')
  await page.getByRole('button', { name: 'Save as your version' }).click()

  await expect(page.getByRole('heading', { name: 'Gooseberries from the garden' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Picture 1 of 1/ })).toBeVisible()
  const mine = (await found()).items.find(f => f.source === 'user')
  expect((await found()).items.map(f => f.id)).not.toContain(original.id)
  const pictures = async (id: string | undefined) => (await ask<Details>(page, 'foods.details', { id })).pictures.length
  await expect.poll(() => pictures(mine?.id)).toBe(1)

  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('heading', { name: original.name })).toBeVisible()
  expect((await found()).items[0]?.id).toBe(original.id)
  expect(await pictures(original.id)).toBe(1)
})
