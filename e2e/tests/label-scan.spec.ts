// Photographing a nutrition label fills in a new food (views/OwnFood.tsx, lib/label-scan.ts). The
// label is drawn here and photographed by the browser, so the text models, ONNX Runtime and the
// worker they run in are the real ones; only the camera is not.
import { expect, test } from '@playwright/test'
import { openApp } from '../open-app.ts'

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

test('a photographed label becomes a food, and is logged', async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000)
  const studio = await browser.newPage({ viewport: { width: 760, height: 1900 } })
  await studio.setContent(LABEL)
  const photo = await studio.screenshot({ type: 'jpeg', quality: 85 })
  await studio.close()

  const headers = { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' }
  const made = await page.request.post('/api/register/password', {
    data: { name: 'Speedy', password: PASSWORD },
    headers
  })
  if (!made.ok())
    expect((await page.request.post('/api/login/password', { data: { password: PASSWORD }, headers })).ok()).toBe(true)
  // on a day of its own: food-speed.spec.ts may be running, and needs today and yesterday to itself
  const d = new Date()
  d.setDate(d.getDate() - 5)
  const day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-')
  await openApp(page, `/#/food?date=${day}`, page.getByRole('button', { name: 'Track', exact: true }))
  await expect(page.getByRole('button', { name: 'Track', exact: true })).toBeEnabled()

  await page.getByRole('button', { name: 'Track', exact: true }).click()
  const [camera] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('dialog').last().getByText('Scan a nutrition label').click()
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
  await expect(page.getByText(name).first()).toBeVisible()
})
