// Food Logging Speed Index, ported from nutrition's e2e (FEATURES.md §22, decided 2026-12-13): how
// many taps the everyday logs take, starting from the Food tab. Typing a food's name or a number
// is free (you have to give it anyway); every tap counts, focusing a field included.
// Budgets: search and log one food ≤ 5, a quick entry ≤ 3, repeat yesterday ≤ 2. Scanning is
// left out here: in a browser there is no camera, so the code is typed (views/FoodBarcode.tsx).
//
// Runs against the whole stack (the `food` project in playwright.config.ts starts `pnpm dev:gym`
// with the catalogue seeded on start), as the one owner of a fresh or reused dev database.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { openApp } from '../open-app.ts'
import { openMeal, openMeals } from '../open-meal.ts'
import { rpcPath } from '../rpc.ts'

test.describe.configure({ mode: 'serial' })

const PASSWORD = 'correct horse battery staple'
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
let page: Page
let taps = 0
const tap = async (l: Locator) => {
  taps++
  await l.click()
}
/** The diary's + and one of the ways it opens: two taps. */
const add = async (way: string) => {
  await tap(page.getByRole('button', { name: 'Add to the diary', exact: true }))
  await tap(sheet().getByRole('button', { name: way, exact: true }))
}
const start = async () => {
  await openApp(page, '/#/food', page.getByRole('heading', { name: 'Food', level: 1 }))
  await expect(page.getByRole('button', { name: 'Add to the diary', exact: true })).toBeVisible()
  taps = 0
}
/** A food query, as the app asks it. */
const ask = (proc: string, input: object) =>
  page.request.get(rpcPath('food.' + proc), { params: { input: JSON.stringify(input) } })
const sheet = () => page.getByRole('dialog').last()

test.beforeAll(async ({ browser, baseURL }) => {
  page = await browser.newPage()
  const headers = { Origin: baseURL!, 'Sec-Fetch-Site': 'same-origin' }
  // the first run makes the owner; a reused database already has one
  const made = await page.request.post('/api/register/password', {
    data: { name: 'Speedy', password: PASSWORD },
    headers
  })
  if (!made.ok())
    expect((await page.request.post('/api/login/password', { data: { password: PASSWORD }, headers })).ok()).toBe(true)
  // the API seeds the catalogue in the background on its first start
  await expect
    .poll(
      async () => {
        const r = await ask('foods.search', { q: 'banana' })
        return r.ok() ? (await r.json()).result.data.items.length : 0
      },
      { timeout: 90_000 }
    )
    .toBeGreaterThan(0)
  // yesterday had a porridge, and today starts empty, for "Repeat yesterday"
  const today = iso(new Date())
  const day = (await (await ask('diary.day', { date: today })).json()) as {
    result: { data: { meals: { entries: { id: string }[] }[] } }
  }
  for (const { id } of day.result.data.meals.flatMap(m => m.entries))
    expect((await page.request.post(rpcPath('food.diary.remove'), { headers, data: { id } })).ok()).toBe(true)
  const before = new Date()
  before.setDate(before.getDate() - 1)
  const yesterday = iso(before)
  const logged = await page.request.post(rpcPath('food.diary.add'), {
    headers,
    data: {
      date: yesterday,
      mealSlot: 'breakfast',
      custom: { name: 'Porridge', nutrients: { energy: 420 } },
      amount: 1,
      unit: 'serving',
      sourceKind: 'custom'
    }
  })
  expect(logged.ok()).toBe(true)
})
test.afterAll(async () => page.close())

test('repeat yesterday: ≤ 2 taps', async () => {
  await start()
  await tap(page.getByRole('button', { name: /^Repeat yesterday/ }))
  const meal = page.getByRole('region', { name: 'Breakfast' })
  await expect(meal.getByText(/^[1-9]\d* foods?$/)).toBeVisible()
  expect(taps).toBeLessThanOrEqual(2)
  await openMeal(page, 'Breakfast')
  await expect(meal.getByRole('button', { name: /^Porridge/ }).first()).toBeVisible()
})

// No budget either: reading, not logging.
test("a meal's name opens what it adds up to", async () => {
  await start()
  await openMeal(page, 'Breakfast')
  const meal = page.getByRole('region', { name: 'Breakfast' })
  const kcal = ((await meal.getByText(/^[\d,]+ kcal$/).textContent()) ?? '').replace(' kcal', '')
  await meal.getByRole('button', { name: 'Breakfast', exact: true }).click()
  await expect(sheet().getByRole('heading', { name: 'Breakfast' })).toBeVisible()
  await expect(sheet().getByText(kcal, { exact: true })).toBeVisible()
})

// Nor here: the meals are what the Diary is for, so the first one is on the screen as it opens. That is on a day with one
// workout: the other specs log theirs on this account, today and maybe while this runs, and each is a chip above the meals.
test('the first meal shows without scrolling, and the rest is behind ⋯', async () => {
  await start()
  await page.addStyleTag({ content: '[role="group"][aria-label="Training"] > button ~ button { display: none }' })
  await expect(page.getByRole('region', { name: 'Breakfast' })).toBeInViewport({ ratio: 1 })
  await page.getByRole('button', { name: 'Food options' }).click()
  for (const item of ['Meal plan', 'Shopping list', 'Food settings'])
    await expect(sheet().getByText(item, { exact: true })).toBeVisible()
  await sheet().getByText('Shopping list', { exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Shopping list', level: 1 })).toBeVisible()
})

// One more than before #336: the search waits for a tap, so the keyboard does not cover the list.
test('search and log one food: ≤ 5 taps', async () => {
  await start()
  await add('Search foods')
  const search = page.getByRole('textbox', { name: 'Search foods' })
  await expect(search).toBeVisible()
  await expect(search).not.toBeFocused()
  await tap(search)
  await search.fill('banana')
  await tap(page.getByRole('button', { name: /^Bananas?,/ }).first())
  await tap(sheet().getByRole('button', { name: 'Log', exact: true }))
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: /Logged/ })
      .first()
  ).toBeVisible()
  expect(taps).toBeLessThanOrEqual(5)
})

test('a quick entry of a number off a menu: ≤ 3 taps', async () => {
  await start()
  await add('Quick entry')
  await expect(sheet().getByLabel('kcal', { exact: true })).toBeFocused()
  await page.keyboard.type('650')
  await tap(sheet().getByRole('button', { name: 'Log', exact: true }))
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: /Added to / })
      .first()
  ).toBeVisible()
  expect(taps).toBeLessThanOrEqual(3)
})

// No budget: what replaced the + on each meal (issue #336).
test("the diary's + opens its ways upwards, closes again, and any meal can be picked", async () => {
  await start()
  const plus = page.locator('#page-fab')
  const ways = ['Search foods', 'Scan a barcode', 'Scan a nutrition label', 'Quick entry', 'Describe your meal']
  await plus.click()
  const tops: number[] = []
  for (const name of ways) {
    const way = sheet().getByRole('button', { name, exact: true })
    await expect(way).toBeInViewport({ ratio: 1 })
    tops.push((await way.boundingBox())?.y ?? Number.NaN)
  }
  expect(tops).toEqual([...tops].sort((a, b) => a - b)) // Search on top, all of them above the button
  expect(Math.max(...tops)).toBeLessThan((await plus.boundingBox())?.y ?? 0)
  // the phone's back, a tap beside them, and the ×
  for (const close of [
    () => page.goBack(),
    () => page.mouse.click(20, 200),
    () => sheet().getByRole('button', { name: 'Close', exact: true }).click()
  ]) {
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await close()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page).toHaveURL(/#\/food$/)
    await plus.click()
  }
  await sheet().getByRole('button', { name: 'Search foods', exact: true }).click()
  for (const meal of ['Dinner', 'Snacks']) {
    await page.getByRole('group', { name: 'Meal', exact: true }).getByRole('button', { name: meal }).click()
    await expect(page.getByRole('heading', { name: `Add to ${meal}`, level: 1 })).toBeVisible()
  }
  // out of the way on the way down, back on the way up, and only on the diary
  await start()
  await page.mouse.move(200, 400)
  await page.mouse.wheel(0, 150)
  await expect(plus).toBeHidden()
  await page.mouse.wheel(0, -60)
  await expect(plus).toBeVisible()
  await page.getByRole('button', { name: 'Foods', exact: true }).click()
  await expect(plus).toHaveCount(0)
})

// From the diary's +: what you log again is one chip away, whatever it is (issue #308).
test('a favourite, a recipe or a saved meal: ≤ 4 taps', async ({ baseURL }) => {
  const headers = { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' }
  const post = async (proc: string, data: object) => {
    const r = await page.request.post(rpcPath('food.' + proc), { headers, data })
    expect(r.ok()).toBe(true)
    return ((await r.json()) as { result: { data: unknown } }).result.data
  }
  const found = (await (await ask('foods.search', { q: 'banana' })).json()) as {
    result: { data: { items: { id: string; name: string }[] } }
  }
  const banana = found.result.data.items[0]
  if (!banana) throw new Error('no banana in the catalogue')
  await post('favourites.set', { foodId: banana.id, on: true })
  await post('recipes.create', {
    name: 'Banana mash',
    servings: 2,
    ingredients: [{ foodId: banana.id, amount: 300, unit: 'g' }]
  })
  const made = (await post('diary.add', {
    date: iso(new Date()),
    mealSlot: 'snacks',
    foodId: banana.id,
    amount: 100,
    unit: 'g'
  })) as { entry: { id: string } }
  await post('savedMeals.create', { name: 'Banana snack', entryIds: [made.entry.id] })

  for (const [chip, name] of [
    ['Favourites', banana.name],
    ['Recipes', 'Banana mash'],
    ['Saved meals', 'Banana snack']
  ] as const) {
    await start()
    await add('Search foods')
    await tap(page.getByRole('button', { name: chip, exact: true }))
    await tap(page.getByRole('button', { name: `Log ${name}, ` }).first())
    // a long name is cut to keep the message on two lines (lib/food-name.ts loggedText): its start says which food
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: `Logged ${name.slice(0, 'Bananas, ripe'.length)}` })
        .first()
    ).toBeVisible()
    expect(taps).toBeLessThanOrEqual(4)
  }
})

// Food's own tabs (issue #308): each has an address, and the Foods tab logs today in two taps.
test('from the Foods tab, a favourite: ≤ 3 taps', async () => {
  await start()
  await tap(page.getByRole('button', { name: 'Foods', exact: true }))
  await expect(page).toHaveURL(/#\/food\/foods$/)
  await tap(page.getByRole('button', { name: 'Favourites', exact: true }))
  await tap(page.getByRole('button', { name: /^Log .*, / }).first())
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: /^Logged .* · / })
      .first()
  ).toBeVisible()
  expect(taps).toBeLessThanOrEqual(3)
  // a category opens over the tab, and goes back to it
  await page.getByRole('button', { name: 'Categories', exact: true }).click()
  await page.locator('.food .sect-b button').first().click()
  await page.getByRole('button', { name: 'Categories', exact: true }).click()
  await expect(page).toHaveURL(/#\/food\/foods\?view=categories$/)
  await page.getByRole('button', { name: 'Targets', exact: true }).click()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Targets', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Diary', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Add to the diary', exact: true })).toBeVisible()
})

// No budget either. Three potatoes in the mash this time, not four: the day changes, the recipe does not.
test('a logged recipe can be made differently for one meal', async ({ baseURL }) => {
  const headers = { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' }
  const post = async (proc: string, data: object) => {
    const r = await page.request.post(rpcPath('food.' + proc), { headers, data })
    expect(r.ok()).toBe(true)
    return ((await r.json()) as { result: { data: unknown } }).result.data
  }
  const { food } = (await post('foods.create', {
    name: 'Test potato',
    basisUnit: 'g',
    nutrients: { energy: 100 }
  })) as { food: { id: string } }
  const { recipe } = (await post('recipes.create', {
    name: 'Test mash',
    servings: 1,
    ingredients: [{ foodId: food.id, amount: 400, unit: 'g' }]
  })) as { recipe: { id: string } }
  await post('diary.add', {
    date: iso(new Date()),
    mealSlot: 'dinner',
    recipeId: recipe.id,
    amount: 1,
    unit: 'serving:portion',
    sourceKind: 'recipe'
  })
  await start()
  await openMeal(page, 'Dinner')
  const entry = page.getByRole('region', { name: 'Dinner' }).getByRole('button', { name: /^Test mash/ })
  await expect(entry.first()).toContainText('400')
  await entry.first().click()
  await sheet().getByRole('button', { name: 'Change ingredients' }).click()
  await page.getByLabel('Amount of Test potato').fill('300')
  await page.getByRole('button', { name: 'Save for this meal only' }).click()
  await openMeal(page, 'Dinner')
  await expect(entry.first()).toContainText('300')
  const kept = (await (await ask('recipes.get', { id: recipe.id })).json()) as {
    result: { data: { recipe: { ingredients: { amount: number }[] } } }
  }
  expect(kept.result.data.recipe.ingredients[0]?.amount).toBe(400)
  await post('recipes.remove', { id: recipe.id })
  await post('foods.remove', { id: food.id })
})

// No budget: typing the digits is what a browser has instead of the camera.
test('a typed barcode finds the food and logs it', async ({ baseURL }) => {
  const code = '4006381333931'
  const headers = { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' }
  const made = await page.request.post(rpcPath('food.foods.create'), {
    headers,
    data: { name: 'Barcode skyr', barcode: code, basisUnit: 'g', nutrients: { energy: 63, protein: 11 } }
  })
  expect([200, 409]).toContain(made.status()) // 409: a reused database has it
  const typed = page.getByRole('textbox', { name: 'Type the barcode' })
  await openApp(page, '/#/food/barcode', typed)
  await typed.fill('123')
  await page.getByRole('button', { name: 'Look up', exact: true }).click()
  await expect(page.getByText('That is not a valid barcode. Check the digits and try again.')).toBeVisible()
  await typed.fill(code)
  await page.getByRole('button', { name: 'Look up', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Barcode skyr' })).toBeVisible()
  await page.getByRole('button', { name: 'Log', exact: true }).click()
  await sheet().getByRole('button', { name: 'Log', exact: true }).click()
  // sent before the page goes; then a fresh start shows it, not only the day kept on the device
  const logged = page.getByRole('button', { name: /^Barcode skyr/ }).first()
  await openMeals(page)
  await expect(logged).toBeVisible()
  await start()
  await openMeals(page)
  await expect(logged).toBeVisible()
})

// No budget: a setting. Reads the goal off Food before and after, with a restart in between.
test('a meal can be left out of the protein meals goal', async ({ baseURL }) => {
  const headers = { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' }
  const post = async (proc: string, data: object) =>
    expect((await page.request.post(rpcPath('food.' + proc), { headers, data })).ok()).toBe(true)
  const date = iso(new Date())
  // the meals as a new account has them, and something to count against
  await post('targets.set', {
    effectiveFrom: date,
    targets: { energy: 2400, protein: 160, carbohydrate: 250, fat: 80 }
  })
  await post('me.update', {
    settings: {
      mealSlots: [
        { id: 'breakfast', name: 'Breakfast' },
        { id: 'lunch', name: 'Lunch' },
        { id: 'dinner', name: 'Dinner', proteinMeal: true },
        { id: 'snacks', name: 'Snacks' }
      ]
    }
  })
  await post('diary.add', {
    date,
    mealSlot: 'snacks',
    custom: { name: 'Big shake', nutrients: { energy: 300, protein: 45 } },
    amount: 1,
    unit: 'serving',
    sourceKind: 'custom'
  })
  // three meals and Snacks: a goal of three, and the shake in Snacks fills a dot
  await openApp(page, '/#/food', page.getByRole('group', { name: 'Protein meals: 1 of 3' }))

  const toggle = (meal: string) => page.getByRole('switch', { name: `${meal} counts as a protein meal` })
  await openApp(page, '/#/settings/food', toggle('Dinner'))
  await expect(toggle('Snacks')).not.toBeChecked()
  await expect(toggle('Dinner')).toBeChecked()
  await toggle('Dinner').click()
  await expect(toggle('Dinner')).not.toBeChecked()
  await openApp(page, '/#/food', page.getByRole('group', { name: 'Protein meals: 1 of 2' }))
})
