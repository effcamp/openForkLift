// @vitest-environment happy-dom
// The barcode in the form of a food and of a supplement of your own: scanned in the app, read from a
// picture in a browser. Only that field changes, and what goes wrong leaves the form as it was.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Food, OwnFoodBody, Supplement, SupplementBody } from '@forklift/contract/food/types'
import type { BarcodeFormat } from '@forklift/contract/food/barcode'
import { foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { aFood, id } from '../test/utils/food-fixtures.ts'
import { formFromSupplement } from '../lib/supplements.ts'

const phone = vi.hoisted(() => ({
  app: true,
  /** what the scanner, or the picture, answers */
  read: async (): Promise<{ code: string; format: string } | null> => null,
  picture: null as File | null,
  /** what was kept while the scanner was open: the form's address and the name typed in it */
  kept: [] as [string, string][],
  /** the supplement form that was kept when Android closed the app */
  back: null as object | null
}))
vi.mock('../lib/food-scan.ts', async original => ({
  ...(await original<object>()),
  canScan: () => phone.app,
  scanFoodBarcode: () => phone.read(),
  foodBarcodeIn: () => phone.read()
}))
vi.mock('../lib/label-scan.ts', async original => ({
  ...(await original<object>()),
  keepingTyped: async (to: string, form: { name: string }, run: () => Promise<unknown>) => {
    phone.kept.push([to, form.name])
    return run()
  },
  keptSupplement: () => phone.back,
  askPhoto: async () => phone.picture
}))

import OwnFood from './OwnFood.tsx'
import SupplementEdit from './SupplementEdit.tsx'

const PENCIL = '4006381333931'
const BAR = aFood(1, 'Oat bar', { source: 'user', brand: 'Mill', barcode: PENCIL, nutrients: { energy: 412.5 } })
const ZINC: Supplement = {
  id: id(2),
  ownerId: 'u',
  source: 'user',
  brand: 'Own',
  name: 'Zinc',
  category: 'mineral',
  form: 'capsule',
  servingQuantity: 1,
  servingUnit: 'capsule',
  servingWeightG: null,
  barcode: null,
  license: '',
  attribution: '',
  sourceUrl: null,
  ingredients: []
}

const serve = () =>
  serveFood({
    'food.me.get': () => ({ user: { id: 'u', energyUnit: 'kcal', unitSystem: 'metric', settings: {} } }),
    'food.foods.get': () => ({ food: BAR }),
    'food.foods.duplicates': () => ({ candidates: [] }),
    'food.foods.create': (b: OwnFoodBody) => ({ food: { ...BAR, ...b } as Food }),
    'food.foods.update': (b: OwnFoodBody) => ({ food: { ...BAR, ...b } as Food }),
    'food.supplements.compounds': () => ({ items: [] }),
    'food.supplements.get': () => ({ supplement: ZINC }),
    'food.supplements.create': (b: SupplementBody) => ({ supplement: { ...ZINC, name: b.name } }),
    'food.supplements.update': (b: SupplementBody) => ({ supplement: { ...ZINC, name: b.name } })
  })
let s: ReturnType<typeof serve>
const screen = foodScreen()
const open = (path: string) =>
  screen.open(path, { '/food/foods/:id': <OwnFood />, '/food/supplements/:id': <SupplementEdit /> })

const SCAN = 'Scan a barcode'
const PICTURE = 'Read the barcode from a picture'
const reads = (code: string, format: BarcodeFormat) => (phone.read = async () => ({ code, format }))

beforeEach(() => {
  phone.app = true
  phone.read = async () => null
  phone.picture = null
  phone.kept = []
  phone.back = null
  s = serve()
})

describe.each([
  { form: 'a food', path: '/food/foods/new' },
  { form: 'a supplement', path: '/food/supplements/new' }
])('the barcode of $form', ({ path }) => {
  it('is scanned into its field, and the rest of the form stays', async () => {
    await open(path)
    await screen.type('Name', 'Granola')
    await screen.type('Protein', '4.2')
    reads(PENCIL, 'ean_13')
    await screen.tap(SCAN)
    await screen.until(async () => expect(await screen.value('Barcode')).toBe(PENCIL))
    expect(await screen.value('Name')).toBe('Granola')
    expect(await screen.value('Protein')).toBe('4.2')
    // Android may close the app behind the scanner: what is typed is kept till it answers
    expect(phone.kept).toEqual([[path, 'Granola']])
    // and it can still be typed
    await screen.type('Barcode', '96385074')
    expect(await screen.value('Barcode')).toBe('96385074')
  })

  it('a UPC-E is written out, since its digits alone can be an EAN-8', async () => {
    await open(path)
    reads('04252614', 'upc_e')
    await screen.tap(SCAN)
    await screen.until(async () => expect(await screen.value('Barcode')).toBe('0042100005264'))
  })

  it('a closed scanner or a refused camera leaves the form as it was', async () => {
    await open(path)
    await screen.type('Name', 'Granola')
    await screen.type('Barcode', PENCIL)
    await screen.tap(SCAN)
    await screen.until(async () => expect(await screen.can(SCAN)).toBe(true))
    expect(screen.said()).toBe('')
    phone.read = async () => {
      throw new Error('Camera permission is needed to scan. Enable it in Settings.')
    }
    await screen.tap(SCAN)
    await screen.until(() => expect(screen.said()).toBe('Camera permission is needed to scan. Enable it in Settings.'))
    expect(await screen.value('Barcode')).toBe(PENCIL)
    expect(await screen.value('Name')).toBe('Granola')
    expect(await screen.can(SCAN)).toBe(true)
  })

  it('is read from a picture in a browser, which says when there is none in it', async () => {
    phone.app = false
    await open(path)
    await screen.type('Name', 'Granola')
    await screen.tap(PICTURE) // backed out of choosing one
    await screen.until(async () => expect(await screen.can(PICTURE)).toBe(true))
    expect(screen.said()).toBe('')
    phone.picture = new File(['x'], 'pack.jpg', { type: 'image/jpeg' })
    await screen.tap(PICTURE)
    await screen.until(() => expect(screen.said()).toContain('No barcode found in that picture.'))
    expect(await screen.value('Barcode')).toBe('')
    reads(PENCIL, 'ean_13')
    await screen.tap(PICTURE)
    await screen.until(async () => expect(await screen.value('Barcode')).toBe(PENCIL))
    expect(await screen.value('Name')).toBe('Granola')
  })
})

describe('a product that is there already', () => {
  it('a food gets another barcode by scanning, and one that is taken says so', async () => {
    await open(`/food/foods/${BAR.id}`)
    expect(await screen.value('Barcode')).toBe(PENCIL)
    reads('3017620422003', 'ean_13')
    await screen.tap(SCAN)
    await screen.until(async () => expect(await screen.value('Barcode')).toBe('3017620422003'))
    s.fail('food.foods.update', 409, 'barcode_exists')
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe('A product with this barcode is already there.'))
    s.fail('food.foods.update', null)
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe('Saved'))
    expect(s.sent('food.foods.update')).toMatchObject([{ name: 'Oat bar', brand: 'Mill', barcode: '3017620422003' }])
  })

  it('a supplement gets its barcode by scanning', async () => {
    await open(`/food/supplements/${ZINC.id}`)
    reads(PENCIL, 'ean_13')
    await screen.tap(SCAN)
    await screen.until(async () => expect(await screen.value('Barcode')).toBe(PENCIL))
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe('Saved'))
    expect(s.sent('food.supplements.update')).toMatchObject([{ name: 'Zinc', brand: 'Own', barcode: PENCIL }])
  })
})

it('has a supplement that was being changed back as typed, and saves it once the product is there', async () => {
  phone.back = { ...formFromSupplement(ZINC, []), name: 'Zinc forte' }
  await open(`/food/supplements/${ZINC.id}`)
  await screen.until(async () => expect(await screen.value('Name')).toBe('Zinc forte'))
  await screen.tap('Save')
  await screen.until(() =>
    expect(s.calls.find(c => c.path === 'food.supplements.update')?.input).toMatchObject({
      id: ZINC.id,
      name: 'Zinc forte'
    })
  )
})
