// A meal of the diary becomes a recipe from its ⋯ (Make a recipe): its foods at the amounts eaten,
// a quick entry left out. Saved with the switch on, one portion of the recipe takes the foods' place
// in the meal and the quick entry stays; saved with it off, the meal stays as it was.
//
// Runs against the whole stack (`pnpm dev:gym`, catalogue seeded), as the one owner of a fresh or
// reused dev database.
import { expect, test, type Page } from '@playwright/test'
import { openApp } from '../open-app.ts'
import { openMeal } from '../open-meal.ts'
import { rpcPath } from '../rpc.ts'

const PASSWORD = 'correct horse battery staple'
// a day of its own: other specs log food today, in the meal the clock picks, which is lunch around noon
const DAY = '2026-05-12'

type Api = {
  post: (proc: string, data: object) => Promise<{ status: number; body: unknown }>
  ask: (proc: string, input: object) => Promise<unknown>
}
type Named = { items: { id: string; name: string }[] }
type Day = { meals: { id: string; entries: { id: string; name: string; recipeId: string | null }[] }[] }

async function signIn(page: Page, baseURL: string): Promise<Api> {
  const headers = { Origin: baseURL, 'Sec-Fetch-Site': 'same-origin' }
  const made = await page.request.post('/api/register/password', {
    data: { name: 'Cook', password: PASSWORD },
    headers
  })
  if (!made.ok())
    expect((await page.request.post('/api/login/password', { data: { password: PASSWORD }, headers })).ok()).toBe(true)
  return {
    post: async (proc, data) => {
      const r = await page.request.post(rpcPath('food.' + proc), { headers, data })
      const body = r.ok() ? ((await r.json()) as { result: { data: unknown } }).result.data : null
      return { status: r.status(), body }
    },
    ask: async (proc, input) => {
      const r = await page.request.get(rpcPath('food.' + proc), { params: { input: JSON.stringify(input) } })
      return ((await r.json()) as { result: { data: unknown } }).result.data
    }
  }
}

/** Lunch on its day: two foods of one's own and a quick entry, after clearing what earlier runs left. */
async function lunch(api: Api, tag: string): Promise<{ foods: string[] }> {
  const day = (await api.ask('diary.day', { date: DAY })) as Day
  for (const e of day.meals.find(m => m.id === 'lunch')?.entries ?? []) await api.post('diary.remove', { id: e.id })
  for (const r of ((await api.ask('recipes.list', {})) as Named).items)
    if (r.name.endsWith('(e2e meal)')) await api.post('recipes.remove', { id: r.id })
  const foods: string[] = []
  for (const [name, energy, amount] of [
    [`Rice ${tag}`, 130, 150],
    [`Chicken ${tag}`, 165, 120]
  ] as const) {
    const made = await api.post('foods.create', { name, basisUnit: 'g', nutrients: { energy, protein: 10, carbs: 20 } })
    const id = (made.body as { food: { id: string } }).food.id
    foods.push(id)
    expect(
      (
        await api.post('diary.add', {
          date: DAY,
          mealSlot: 'lunch',
          foodId: id,
          amount,
          unit: 'g',
          sourceKind: 'search'
        })
      ).status
    ).toBe(200)
  }
  const quick = await api.post('diary.add', {
    date: DAY,
    mealSlot: 'lunch',
    amount: 1,
    unit: 'serving',
    custom: { name: 'Sauce (quick)', nutrients: { energy: 80 } },
    sourceKind: 'custom'
  })
  expect(quick.status).toBe(200)
  return { foods }
}

async function makeRecipe(page: Page, tag: string) {
  await openApp(page, `/#/food?date=${DAY}`, page.getByRole('region', { name: 'Lunch', exact: true }))
  await openMeal(page, 'Lunch')
  await page.getByRole('button', { name: 'More for Lunch' }).click()
  await page.getByRole('button', { name: 'Make a recipe' }).click()
  await expect(page.getByRole('heading', { name: 'New recipe' })).toBeVisible()
  // named after its main food, one portion, the foods at the amounts eaten, the quick entry left out
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(`Chicken ${tag}`)
  await expect(page.getByLabel('Amount of Rice ' + tag)).toHaveValue('150')
  await expect(page.getByLabel('Amount of Chicken ' + tag)).toHaveValue('120')
  await expect(page.getByText('Left out: Sauce (quick).')).toBeVisible()
  await page.getByLabel('Name', { exact: true }).fill(`Chicken rice ${tag} (e2e meal)`)
}

const lunchOf = async (api: Api) =>
  ((await api.ask('diary.day', { date: DAY })) as Day).meals.find(m => m.id === 'lunch')?.entries ?? []

test('a meal becomes a recipe that takes its foods’ place', async ({ page, baseURL }) => {
  const api = await signIn(page, baseURL ?? '')
  const tag = `r${Date.now() % 100000}`
  const { foods } = await lunch(api, tag)
  await makeRecipe(page, tag)
  await page.getByRole('switch', { name: 'Put it in Lunch instead of its foods' }).click()
  await page.screenshot({ path: test.info().outputPath('editor.png'), fullPage: true })
  await page.getByRole('button', { name: 'Save and put it in Lunch' }).click()
  await expect(page.getByRole('heading', { name: 'New recipe' })).toBeHidden()
  await openMeal(page, 'Lunch')
  await expect(page.getByRole('region', { name: 'Lunch' }).getByRole('button', { name: /^Chicken rice/ })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('replaced.png') })
  const entries = await lunchOf(api)
  expect(entries.map(e => e.name)).toEqual([`Chicken rice ${tag} (e2e meal)`, 'Sauce (quick)'])
  expect(entries[0]?.recipeId).toBeTruthy()
  await api.post('recipes.remove', { id: entries[0]?.recipeId ?? '' })
  for (const e of entries) await api.post('diary.remove', { id: e.id })
  for (const id of foods) await api.post('foods.remove', { id })
})

test('a meal becomes a recipe and stays as it was', async ({ page, baseURL }) => {
  const api = await signIn(page, baseURL ?? '')
  const tag = `k${Date.now() % 100000}`
  const { foods } = await lunch(api, tag)
  await makeRecipe(page, tag)
  await expect(page.getByRole('switch', { name: 'Put it in Lunch instead of its foods' })).toHaveAttribute(
    'aria-checked',
    'false'
  )
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'New recipe' })).toBeHidden()
  const entries = await lunchOf(api)
  expect(entries.map(e => e.name)).toEqual([`Rice ${tag}`, `Chicken ${tag}`, 'Sauce (quick)'])
  const saved = ((await api.ask('recipes.list', {})) as Named).items.find(
    r => r.name === `Chicken rice ${tag} (e2e meal)`
  )
  expect(saved).toBeTruthy()
  await api.post('recipes.remove', { id: saved?.id ?? '' })
  for (const e of entries) await api.post('diary.remove', { id: e.id })
  for (const id of foods) await api.post('foods.remove', { id })
})
