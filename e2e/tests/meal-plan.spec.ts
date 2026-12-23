// A planned meal waits in its meal today and ahead, can be skipped on one day, and is gone once its
// day is over (issue #332). Then the diary's ⋯ on a meal: a small menu, with a short sheet behind what needs
// an answer. Last, every meal starts as one line, or open with the switch off (Settings → Food), and its arrow
// stays in one place (issue #364). All of them go by the account's one meal plan or that one switch, so they
// share a file: a file's tests run one after the other, and two files at once changed them under each other.
import { expect, test } from '@playwright/test'
import { PASSWORD } from '../device.ts'
import { openApp } from '../open-app.ts'
import { openMeal } from '../open-meal.ts'
import { rpcPath } from '../rpc.ts'

test.use({ viewport: { width: 360, height: 780 }, hasTouch: true })

// a day of its own, far from what the other specs look at
const FOLD_DAY = '2026-04-07'

test.beforeEach(async ({ page, baseURL }) => {
  const headers = { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' }
  const signIn = await page.request.post('/api/login/password', { data: { password: PASSWORD }, headers })
  expect(signIn.ok()).toBe(true)
  // meals start as one line, also after a run that was cut short with the switch off
  const folded = { opId: crypto.randomUUID(), kind: 'setting', id: 'foldMeals', baseVersion: 0, at: Date.now() }
  const reset = await page.request.post(rpcPath('sync.push'), {
    headers,
    data: { changes: [{ ...folded, ord: null, data: true }] }
  })
  expect(reset.ok()).toBe(true)
})

test('skip a planned meal on one day, and none wait on days gone by', async ({ page, baseURL }) => {
  const headers = { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' }
  const call = async (path: string, data: unknown) => {
    const r = await page.request.post('/api/trpc/' + path, { headers, data })
    expect(r.ok(), path).toBe(true)
    const made = Object.values(((await r.json()) as { result: { data: Record<string, { id?: string }> } }).result.data)
    return made[0]?.id ?? ''
  }
  const custom = { name: 'Planned smoothie', nutrients: { energy: 590 } }
  const entryId = await call('food.diary.add', {
    date: '2026-02-02',
    mealSlot: 'lunch',
    custom,
    amount: 1,
    unit: 'serving',
    sourceKind: 'custom'
  })
  const mealId = await call('food.savedMeals.create', { name: 'Smoothie lunch', entryIds: [entryId] })
  const mealPlan = [{ id: 'e2e', mealId, slot: 'lunch', days: [0, 1, 2, 3, 4, 5, 6] }]
  await call('food.me.update', { settings: { mealPlan } })

  const waiting = page.getByRole('button', { name: 'Eaten: log Smoothie lunch' })
  const skip = page.getByRole('button', { name: 'Skip Smoothie lunch on this day' })
  const lunch = page.getByRole('region', { name: 'Lunch' })
  // the closed meal says that something waits in it
  await openApp(page, '/#/food', lunch.getByText(/1 planned$/))
  await openMeal(page, 'Lunch')
  await expect(waiting).toBeVisible()
  await skip.click()
  await expect(waiting).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(waiting).toBeVisible()
  await skip.click()
  await expect(waiting).toHaveCount(0)

  // only that day: tomorrow still has it, and yesterday never shows it
  const shown = page.locator('.food-daybar-d')
  await page.getByRole('button', { name: 'Next day' }).click()
  await expect(shown).toHaveText(/Tomorrow/)
  await openMeal(page, 'Lunch')
  await expect(waiting).toBeVisible()
  await page.getByRole('button', { name: 'Previous day' }).click()
  await expect(shown).toHaveText(/Today/)
  await openMeal(page, 'Lunch')
  await expect(waiting).toHaveCount(0)
  await page.getByRole('button', { name: 'Previous day' }).click()
  await expect(page.locator('.food-daybar-d')).toHaveText(/Yesterday/)
  await openMeal(page, 'Lunch')
  await expect(waiting).toHaveCount(0)

  // kept on the server, not only on this screen
  await openApp(page, '/#/food', lunch)
  await openMeal(page, 'Lunch')
  await expect(waiting).toHaveCount(0)

  await call('food.savedMeals.remove', { id: mealId })
  await call('food.diary.remove', { id: entryId })
})

test("a meal's menu copies, saves and plans it", async ({ page, baseURL }) => {
  const headers = { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' }
  const post = async (path: string, data: unknown) => {
    const r = await page.request.post(rpcPath('food.' + path), { headers, data })
    expect(r.ok(), path).toBe(true)
  }
  const ask = async (path: string, input?: unknown) => {
    const params = new URLSearchParams(input === undefined ? {} : { input: JSON.stringify(input) })
    return ((await (await page.request.get(rpcPath('food.' + path), { params })).json()) as { result: { data: never } })
      .result.data
  }
  // days of their own, far from what the other specs look at
  type Day = { meals: { id: string; entries: { id: string; name: string }[] }[] }
  const lunch = async (date: string) =>
    ((await ask('diary.day', { date })) as Day).meals.find(m => m.id === 'lunch')?.entries ?? []
  const days = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05']
  for (const d of days) for (const { id } of await lunch(d)) await post('diary.remove', { id })
  await post('diary.add', {
    date: '2026-03-02',
    mealSlot: 'lunch',
    custom: { name: 'Menu stew', nutrients: { energy: 500 } },
    amount: 1,
    unit: 'serving',
    sourceKind: 'custom'
  })

  const more = page.getByRole('button', { name: 'More for Lunch', exact: true })
  const menu = page.getByRole('dialog', { name: 'More for Lunch' })
  const stew = page.getByRole('region', { name: 'Lunch' }).getByRole('button', { name: /^Menu stew/ })
  await openApp(page, '/#/food?date=2026-03-03', page.getByRole('region', { name: 'Lunch' }))
  await openMeal(page, 'Lunch')

  // an empty meal can only be copied into, in one tap
  await more.click()
  await expect(menu.getByText('Save as meal')).toHaveCount(0)
  await menu.getByText('Copy from the day before').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(stew).toHaveCount(1)

  // to other days, and back again with Undo
  await more.click()
  await menu.getByText('Copy to…').click()
  const sheet = page.getByRole('dialog').last()
  const picks = sheet.getByRole('group', { name: 'Copy to' }).getByRole('button')
  await picks.nth(0).click()
  await picks.nth(1).click()
  await sheet.getByRole('button', { name: 'Copy to 2 days' }).click()
  await expect.poll(async () => (await lunch('2026-03-04')).length + (await lunch('2026-03-05')).length).toBe(2)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(async () => (await lunch('2026-03-04')).length + (await lunch('2026-03-05')).length).toBe(0)

  // saved: planning is there for who wants it, and off
  const saved = async () => (await ask('savedMeals.list')) as { items: { id: string; name: string }[] }
  const planOf = async () =>
    ((await ask('me.get')) as { user: { settings: { mealPlan?: { mealId: string; slot: string }[] } } }).user.settings
      .mealPlan ?? []
  const before = (await planOf()).length
  await more.click()
  await menu.getByText('Save as meal').click()
  await expect(sheet.getByRole('switch', { name: 'Plan it on days' })).not.toBeChecked()
  await expect(sheet.getByRole('group', { name: 'Plan it on days' })).toHaveCount(0)
  await sheet.getByLabel('Name of the saved meal').fill('Stew only')
  await sheet.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await saved()).items.some(m => m.name === 'Stew only')).toBe(true)
  expect(await planOf()).toHaveLength(before)

  await more.click()
  await menu.getByText('Save as meal').click()
  await sheet.getByLabel('Name of the saved meal').fill('Stew planned')
  await sheet.getByRole('switch', { name: 'Plan it on days' }).click()
  await sheet.getByRole('button', { name: 'Save and plan' }).click()
  await expect.poll(async () => (await planOf()).length).toBe(before + 1)
  const { items } = await saved()
  const planned = items.find(m => m.name === 'Stew planned')
  expect((await planOf()).at(-1)).toMatchObject({ mealId: planned?.id, slot: 'lunch' })

  await post('me.update', { settings: { mealPlan: (await planOf()).filter(p => p.mealId !== planned?.id) } })
  for (const m of items.filter(x => /^Stew (only|planned)$/.test(x.name))) await post('savedMeals.remove', { id: m.id })
  for (const d of days) for (const { id } of await lunch(d)) await post('diary.remove', { id })
})

test('meals start collapsed, open on a tap, and start open with the setting off', async ({ page, baseURL }) => {
  const headers = { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' }
  const post = async (path: string, data: unknown) =>
    expect((await page.request.post(rpcPath('food.' + path), { headers, data })).ok(), path).toBe(true)
  const clear = async () => {
    const r = await page.request.get(rpcPath('food.diary.day'), {
      params: { input: JSON.stringify({ date: FOLD_DAY }) }
    })
    const day = (await r.json()) as { result: { data: { meals: { entries: { id: string }[] }[] } } }
    for (const { id } of day.result.data.meals.flatMap(m => m.entries)) await post('diary.remove', { id })
  }
  const log = (mealSlot: string, name: string, nutrients: Record<string, number>) =>
    post('diary.add', {
      date: FOLD_DAY,
      mealSlot,
      custom: { name, nutrients },
      amount: 1,
      unit: 'serving',
      sourceKind: 'custom'
    })
  await clear()
  await log('breakfast', 'Fold oats', { energy: 300, protein: 10, carbohydrate: 50, fat: 6 })
  await log('breakfast', 'Fold eggs', { energy: 150, protein: 12, carbohydrate: 1, fat: 10 })
  await log('lunch', 'Fold soup', { energy: 400, protein: 20, carbohydrate: 40, fat: 15 })

  const breakfast = page.getByRole('region', { name: 'Breakfast' })
  const lunch = page.getByRole('region', { name: 'Lunch' })
  const soup = lunch.getByRole('button', { name: /^Fold soup/ })
  const oats = breakfast.getByRole('button', { name: /^Fold oats/ })
  await openApp(page, `/#/food?date=${FOLD_DAY}`, lunch.getByText('1 food', { exact: true }))
  await expect(oats).toHaveCount(0)
  await expect(soup).toHaveCount(0)
  for (const part of ['2 foods', 'Protein 22 g', 'Carbs 51 g', 'Fat 16 g']) await expect(breakfast).toContainText(part)
  await expect(breakfast).toContainText('450 kcal')

  // every meal, an empty one too, and the arrow does not move
  const arrow = (name: string) => page.getByRole('region', { name }).locator('.food-mealcard-c')
  // where it is on its card: a tap may scroll the page first
  const spot = async (name: string) => {
    const [card, at] = [await page.getByRole('region', { name }).boundingBox(), await arrow(name).boundingBox()]
    return card && at && { x: at.x - card.x, y: Math.round(at.y - card.y) }
  }
  for (const name of ['Breakfast', 'Lunch', 'Dinner', 'Snacks']) {
    const before = await spot(name)
    await page.getByRole('region', { name }).getByRole('button', { expanded: false }).click()
    await expect(page.getByRole('button', { name: `Collapse ${name}` })).toBeVisible()
    expect(await spot(name)).toEqual(before)
    await arrow(name).click()
    await expect(page.getByRole('button', { name: `Collapse ${name}` })).toHaveCount(0)
    expect(await spot(name)).toEqual(before)
  }
  // one opened does not close another
  await breakfast.getByRole('button').click()
  await lunch.getByRole('button').click()
  await expect(oats).toBeVisible()
  await expect(soup).toBeVisible()

  const setting = page.getByRole('switch', { name: 'Start with meals collapsed' })
  // the server has the change before the page goes: a setting left unsent would be lost with it
  const toggle = async () => {
    await openApp(page, '/#/settings/food', setting)
    const sent = page.waitForResponse(
      r => r.url().includes('sync.exchange') && r.ok() && !!r.request().postData()?.includes('foldMeals')
    )
    await setting.click()
    await sent
  }
  await toggle()
  await openApp(page, `/#/food?date=${FOLD_DAY}`, oats)
  await breakfast.getByRole('button', { name: 'Collapse Breakfast' }).click()
  await expect(oats).toHaveCount(0)

  // as it was, for the other specs
  await toggle()
  await expect(setting).toBeChecked()
  await clear()
})
