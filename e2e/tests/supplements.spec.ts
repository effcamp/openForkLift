// A supplement's times are changed where they stand and kept by Save (issue #362), and one taken
// shows on the diary with what it adds to the day, or that its label adds nothing (issue #363).
import { expect, test } from '@playwright/test'
import { openApp } from '../open-app.ts'
import { rpcPath } from '../rpc.ts'

test.use({ viewport: { width: 360, height: 780 }, hasTouch: true })

const PASSWORD = 'correct horse battery staple'
// a day of its own, far from what the other specs look at
const DAY = '2026-04-21'

test('a changed time sticks, and what was taken shows on the diary', async ({ page, baseURL }) => {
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
  /** Takes back what was taken on the day, a failed run's too. */
  const clear = async () => {
    const list = await page.request.get(rpcPath('food.intakes.list'), {
      params: { input: JSON.stringify({ from: DAY, to: DAY }) }
    })
    const taken = (await list.json()) as { result: { data: { items: { id: string }[] } } }
    for (const { id } of taken.result.data.items)
      expect((await page.request.post(rpcPath('food.intakes.remove'), { headers, data: { id } })).ok()).toBe(true)
  }
  await clear()
  const create = async (name: string, line: object) => {
    const product = {
      name,
      category: 'other',
      form: 'powder',
      servingQuantity: 2,
      servingUnit: 'scoop',
      servingWeightG: 8.6,
      ingredients: [line]
    }
    const r = await page.request.post(rpcPath('food.supplements.create'), { headers, data: product })
    expect(r.ok()).toBe(true)
    const { result } = (await r.json()) as { result: { data: { supplement: { id: string } } } }
    const { id } = result.data.supplement
    const added = await page.request.post(rpcPath('food.stack.add'), { headers, data: { supplementId: id } })
    expect(added.ok()).toBe(true)
    return id
  }
  const stamp = Date.now()
  const collagen = `Collagen ${stamp}`
  const herb = `Herb ${stamp}`
  const ids = [
    await create(collagen, {
      name: 'Protein',
      amount: 7,
      unit: 'g',
      amountBasis: 'nutrient',
      nutrientCode: 'protein'
    }),
    await create(herb, { name: 'Ashwagandha', amount: 600, unit: 'mg', amountBasis: 'ingredient' })
  ]

  const product = (name: string) => page.getByRole('button', { name: new RegExp(name) })
  const sheet = page.getByRole('dialog').last()
  await openApp(page, `/#/food/supplements?date=${DAY}`, product(collagen))
  await product(collagen).click()
  await sheet.getByRole('button', { name: 'Add time' }).click()
  await sheet.getByLabel('Time', { exact: true }).fill('21:30')
  await sheet.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(product(collagen)).toContainText('9:30 PM')
  await product(collagen).click()
  await expect(sheet.getByLabel('Time', { exact: true })).toHaveValue('21:30')
  await sheet.getByLabel('Time', { exact: true }).fill('07:15')
  // its reminder's snooze lengths, all three until some are turned off (issue #418)
  const snooze = (m: number) => sheet.getByRole('button', { name: `Snooze ${m} min` })
  for (const m of [15, 30, 60]) await expect(snooze(m)).toHaveAttribute('aria-pressed', 'true')
  await snooze(30).click()
  await sheet.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(product(collagen)).toContainText('7:15 AM')
  await expect(product(collagen)).not.toContainText('9:30 PM')
  await product(collagen).click()
  await expect(snooze(30)).toHaveAttribute('aria-pressed', 'false')
  await expect(snooze(15)).toHaveAttribute('aria-pressed', 'true')
  // leaving the stack and coming back with Undo keeps them
  await sheet.getByRole('button', { name: 'Remove from your supplements' }).click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await product(collagen).click()
  await expect(snooze(30)).toHaveAttribute('aria-pressed', 'false')
  await sheet.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  for (const name of [collagen, herb]) {
    await product(name).click()
    if (name === herb) await expect(sheet.getByText(/^Nothing on this label counts in the totals/)).toBeVisible()
    await sheet.getByRole('button', { name: 'Take now' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // it is listed once, as taken (issue #455)
    await expect(product(name)).toContainText('Taken')
  }

  const day = page.getByRole('region', { name: 'Supplements', exact: true })
  await openApp(page, `/#/food?date=${DAY}`, day.getByText(collagen))
  const row = (name: string) => day.locator('.food-dose').filter({ hasText: name })
  await expect(row(collagen)).toContainText('+ Protein 7 g')
  await expect(row(collagen)).toContainText('Dose taken')
  await expect(row(herb)).toContainText('Its label has nothing to add to the totals')
  await expect(page.locator('.food-totals')).toContainText(/Protein\s*7/)

  // a label read wrong: its protein is filled in afterwards, and counts for what was taken too
  await openApp(page, `/#/food/supplements?date=${DAY}`, product(herb))
  await product(herb).click()
  await sheet.getByRole('button', { name: 'Edit product' }).click()
  const protein = page.getByLabel('Protein', { exact: true })
  await expect(protein).toHaveValue('')
  await protein.fill('5')
  await page.getByLabel('Energy', { exact: true }).fill('30')
  await expect(page.getByRole('textbox', { name: 'Ingredient' })).toHaveValue('Ashwagandha')
  await expect(page.getByRole('switch', { name: 'Correct past doses' })).toBeChecked()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(sheet.getByText('5 g', { exact: true })).toBeVisible()
  await openApp(page, `/#/food?date=${DAY}`, row(herb))
  await expect(row(herb)).toContainText('+ Protein 5 g, 30 kcal')
  await expect(page.locator('.food-totals')).toContainText(/Protein\s*12/)

  // as it was: deleting a product keeps what was taken, so that goes first
  await clear()
  for (const id of ids)
    expect((await page.request.post(rpcPath('food.supplements.remove'), { headers, data: { id } })).ok()).toBe(true)
})
