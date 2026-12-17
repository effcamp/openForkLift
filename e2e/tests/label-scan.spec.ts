// Photographing a nutrition label fills in a new food (views/OwnFood.tsx, lib/label-scan.ts), and a
// supplement's label a new supplement (views/SupplementEdit.tsx). The
// label is drawn here and photographed by the browser, so the text models, ONNX Runtime and the
// worker they run in are the real ones; only the camera is not.
import { expect, test, type Browser, type Page } from '@playwright/test'
import { openApp } from '../open-app.ts'
import { openMeals } from '../open-meal.ts'

const PASSWORD = 'correct horse battery staple'
const LABEL = `<body style="margin:0;background:#777"><div style="margin:500px 90px 700px;width:560px;padding:14px;
  background:#fff;border:3px solid #000;font:30px/1.35 Arial,Helvetica,'Liberation Sans',sans-serif;transform:rotate(1.5deg)">
  <b style="font-size:46px">Nutrition Facts<br>Valeur nutritive</b><br>Per 1 tbsp (15 g)<br>pour 1 c. à soupe (15 g)
  <hr><b style="font-size:38px">Calories 90</b>
  ${[
    ['<b>Fat / Lipides</b> 8 g', '11 %'],
    ['&emsp;Saturated / saturés 1.5 g', '8 %'],
    ['&emsp;+ Trans / trans 0 g', ''],
    ['<b>Carbohydrate / Glucides</b> 4 g', ''],
    ['&emsp;Fibre / Fibres 1 g', '4 %'],
    ['&emsp;Sugars / Sucres 1 g', '1 %'],
    ['<b>Protein / Protéines</b> 3 g', ''],
    ['<b>Cholesterol / Cholestérol</b> 0 mg', ''],
    ['<b>Sodium</b> 65 mg', '3 %'],
    ['Potassium 75 mg', '2 %'],
    ['Calcium 10 mg', '1 %'],
    ['Iron / Fer 0.3 mg', '2 %']
  ]
    .map(
      ([a, b]) =>
        `<div style="display:flex;justify-content:space-between;border-top:2px solid #000"><span>${a}</span><span>${b}</span></div>`
    )
    .join('')}</div></body>`

async function photograph(browser: Browser, html: string): Promise<Buffer> {
  const studio = await browser.newPage({ viewport: { width: 760, height: 1900 } })
  await studio.setContent(html)
  const photo = await studio.screenshot({ type: 'jpeg', quality: 85 })
  await studio.close()
  return photo
}
async function signIn(page: Page, baseURL: string | undefined): Promise<void> {
  const headers = { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' }
  await expect(async () => {
    const made = await page.request.post('/api/register/password', {
      data: { name: 'Speedy', password: PASSWORD },
      headers
    })
    const ok =
      made.ok() || (await page.request.post('/api/login/password', { data: { password: PASSWORD }, headers })).ok()
    expect(ok).toBe(true)
  }).toPass()
}

test('a photographed label becomes a food, and is logged', async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000)
  const photo = await photograph(browser, LABEL)
  await signIn(page, baseURL)
  // on a day of its own: food-speed.spec.ts may be running, and needs today and yesterday to itself
  const d = new Date()
  d.setDate(d.getDate() - 5)
  const day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-')
  await openApp(page, `/#/food?date=${day}`, page.getByRole('button', { name: 'Add to the diary', exact: true }))

  await page.getByRole('button', { name: 'Add to the diary', exact: true }).click()
  await page.getByRole('button', { name: 'Scan a nutrition label', exact: true }).click()
  const [camera] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Choose from gallery' }).click()
  ])
  await camera.setFiles({ name: 'label.jpg', mimeType: 'image/jpeg', buffer: photo })

  await expect(page.getByText(/^Read \d+ lines/)).toBeVisible({ timeout: 60_000 })
  await expect(page.getByLabel('Serving size')).toHaveValue('15')
  await expect(page.getByLabel('Serving name')).toHaveValue('1 tbsp')
  for (const [line, value] of Object.entries({
    energy: '90',
    fat: '8',
    saturated_fat: '1.5',
    trans_fat: '0',
    carbohydrate: '4',
    fibre: '1',
    sugars: '1',
    protein: '3',
    cholesterol: '0',
    sodium: '65',
    potassium: '75',
    calcium: '10',
    iron: '0.3'
  }))
    await expect(page.locator(`#of-${line}`)).toHaveValue(value)
  await expect(page.getByText('Check this one')).toHaveCount(0)

  const name = `Peanut butter ${Date.now()}`
  await page.getByLabel('Name', { exact: true }).fill(name)
  await page.getByRole('button', { name: 'Add to your foods' }).click()
  await page.getByRole('dialog').last().getByRole('button', { name: 'Log', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: /Added/ }).first()).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/food\\?date=${day}$`))
  await openMeals(page)
  await expect(page.locator('.food-meals').getByText(name)).toBeVisible()
})

const FACTS = `<body style="margin:0;background:#777"><div style="margin:500px 70px 700px;width:600px;padding:14px;
  background:#fff;border:3px solid #000;font:27px/1.5 Arial,Helvetica,'Liberation Sans',sans-serif;transform:rotate(-1deg)">
  <b style="font-size:46px">Supplement Facts</b><br>Serving Size 2 Capsules<br>Servings Per Container 60
  ${[
    ['<b>Amount Per Serving</b>', '<b>% Daily Value</b>'],
    ['Vitamin D3 (as cholecalciferol)', '25 mcg', '125%'],
    ['Magnesium (as glycinate)', '200 mg', '48%'],
    ['Zinc (as picolinate)', '15 mg', '136%'],
    ['Ashwagandha Extract', '600 mg', '']
  ]
    .map(
      ([a, ...b]) =>
        `<div style="display:flex;border-top:2px solid #000"><span style="flex:1">${a}</span>${b.map(x => `<span style="width:110px;text-align:right;white-space:nowrap">${x}</span>`).join('')}</div>`
    )
    .join('')}<hr>Other Ingredients: Vegetable capsule, rice flour.</div></body>`

test("a supplement's label fills in its form", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000)
  const photo = await photograph(browser, FACTS)
  await signIn(page, baseURL)
  const add = page.getByRole('button', { name: 'Find a supplement' }).first()
  await openApp(page, '/#/food/supplements', add)
  await add.click()
  await page.getByRole('button', { name: 'Scan its label' }).click()
  const [gallery] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Choose from gallery' }).click()
  ])
  await gallery.setFiles({ name: 'facts.jpg', mimeType: 'image/jpeg', buffer: photo })

  await expect(page.getByText('Read 4 lines')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByLabel('Serving size')).toHaveValue('2')
  const names = page.getByRole('textbox', { name: 'Ingredient' })
  for (const [i, name] of [/^Vitamin D3/, /^Magnesium/, /^Zinc/, /^Ashwagandha Extract$/].entries())
    await expect(names.nth(i)).toHaveValue(name)
  for (const [i, amount] of ['25', '200', '15', '600'].entries())
    await expect(page.getByLabel('Amount', { exact: true }).nth(i)).toHaveValue(amount)

  const name = `Night stack ${Date.now()}`
  await page.getByLabel('Name', { exact: true }).fill(name)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  // back on the list, with the product open
  await expect(page.getByRole('dialog').getByText(name)).toBeVisible()
})
