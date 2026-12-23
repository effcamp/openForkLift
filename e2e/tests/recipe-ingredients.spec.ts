// A recipe's ingredient comes the ways a diary entry does: a food logged at dinner goes in from the
// diary at the amount eaten, and a product found by its barcode goes in from the barcode's screen,
// which comes back to the recipe as it was left. In a browser the barcode is typed. A product only ever
// put in a recipe is then in Recent, in both places that have it.
//
// Runs against the whole stack (`pnpm dev:gym`, catalogue seeded), as the one owner of a fresh or
// reused dev database.
import { expect, test, type Page } from '@playwright/test'
import { openApp } from '../open-app.ts'
import { rpcPath } from '../rpc.ts'

const PASSWORD = 'correct horse battery staple'
const VEG = '2000000001012'
const NOODLES = '2000000001029'
const NAME = 'Chicken noodles (e2e)'
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

type Api = {
  /** a food mutation: its status, and what it answered when it went through */
  post: (proc: string, data: object) => Promise<{ status: number; body: unknown }>
  /** a food query's answer */
  ask: (proc: string, input: object) => Promise<unknown>
}
type Named = { items: { id: string; name: string }[] }

async function signIn(page: Page, baseURL: string): Promise<Api> {
  const headers = { Origin: baseURL, 'Sec-Fetch-Site': 'same-origin' }
  const made = await page.request.post('/api/register/password', {
    data: { name: 'Cook', password: PASSWORD },
    headers
  })
  if (!made.ok())
    expect((await page.request.post('/api/login/password', { data: { password: PASSWORD }, headers })).ok()).toBe(true)
  return {
    post: async (proc: string, data: object) => {
      const r = await page.request.post(rpcPath('food.' + proc), { headers, data })
      const body = r.ok() ? ((await r.json()) as { result: { data: unknown } }).result.data : null
      return { status: r.status(), body }
    },
    ask: async (proc: string, input: object) => {
      const r = await page.request.get(rpcPath('food.' + proc), { params: { input: JSON.stringify(input) } })
      return ((await r.json()) as { result: { data: unknown } }).result.data
    }
  }
}

/** A food of one's own with this barcode: made, or found from an earlier run. */
async function product(api: Api, name: string, barcode: string): Promise<{ id: string }> {
  await api.post('foods.create', { name, barcode, basisUnit: 'g', nutrients: { energy: 40, protein: 2, carbs: 7 } })
  const found = (await api.ask('foods.barcode', { code: barcode })) as { status: string; food?: { id: string } }
  expect(found.status).toBe('found')
  expect(found.food).toBeTruthy()
  return found.food ?? { id: '' }
}

test('ingredients from the diary and from a barcode', async ({ page, baseURL }) => {
  const api = await signIn(page, baseURL ?? '')
  const veg = await product(api, 'Veggie mix (e2e)', VEG)
  await product(api, 'Rice noodles (e2e)', NOODLES)
  for (const r of ((await api.ask('recipes.list', {})) as Named).items)
    if (r.name === NAME) await api.post('recipes.remove', { id: r.id })
  const logged = await api.post('diary.add', {
    date: iso(new Date()),
    mealSlot: 'dinner',
    foodId: veg.id,
    amount: 200,
    unit: 'g',
    sourceKind: 'barcode'
  })
  expect(logged.status).toBe(200)

  const sheet = () => page.getByRole('dialog').last()
  await openApp(page, '/#/food/recipes/new', page.getByRole('heading', { name: 'New recipe' }))
  await page.getByLabel('Name', { exact: true }).fill(NAME)

  // the dinner logged today, at the amount eaten
  await page.getByRole('button', { name: 'Add an ingredient' }).click()
  await sheet().getByRole('button', { name: 'From your diary' }).click()
  await sheet().getByRole('checkbox', { name: 'Veggie mix (e2e)' }).first().click()
  await sheet().getByRole('button', { name: 'Add 1 food' }).click()
  await expect(page.getByLabel('Amount of Veggie mix (e2e)')).toHaveValue('200')

  // a barcode: its screen finds the product, and the recipe comes back as it was
  await page.getByRole('button', { name: 'Add an ingredient' }).click()
  await sheet().getByRole('button', { name: 'Scan a barcode' }).click()
  await page.getByRole('textbox', { name: 'Type the barcode' }).fill(NOODLES)
  await page.getByRole('button', { name: 'Look up', exact: true }).click()
  await page.getByRole('button', { name: 'Add to the recipe' }).click()
  await expect(page.getByRole('heading', { name: 'New recipe' })).toBeVisible()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(NAME)
  await expect(page.getByLabel('Amount of Veggie mix (e2e)')).toHaveValue('200')
  await expect(page.getByLabel('Amount of Rice noodles (e2e)')).toHaveValue('100')

  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'New recipe' })).toBeHidden()
  const saved = ((await api.ask('recipes.list', {})) as Named).items.find(r => r.name === NAME)
  expect(saved).toBeTruthy()
  const id = saved?.id ?? ''
  const { recipe } = (await api.ask('recipes.get', { id })) as { recipe: { ingredients: { amount: number }[] } }
  expect(recipe.ingredients.map(i => i.amount)).toEqual([200, 100])

  // the noodles were never logged, and are easy to find again
  await openApp(page, '/#/food/recipes/new', page.getByRole('heading', { name: 'New recipe' }))
  await page.getByRole('button', { name: 'Add an ingredient' }).click()
  await expect(sheet().getByRole('button', { name: /^Rice noodles \(e2e\)/ })).toBeVisible()
  await openApp(page, '/#/food/add?meal=dinner', page.getByRole('button', { name: 'Log Rice noodles (e2e), 100 g' }))

  await api.post('recipes.remove', { id })
  await api.post('diary.remove', { id: (logged.body as { entry: { id: string } }).entry.id })
})
