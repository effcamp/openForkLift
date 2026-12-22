import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { supplements } from '@/db/schema'
import { freshDb, run, runMigration, signUp, userOf } from '../helpers'
import { rings } from '@/modules/analytics/service'
import { normalizeDsldLabel } from '@/modules/sources/dsld'
import { upsertFoods } from '@/modules/foods/service'
import { supplementByBarcode, upsertSupplements } from '@/modules/supplements/service'

const label = (id: string) => normalizeDsldLabel(JSON.parse(readFileSync(new URL(`../../../../../catalogue/foods/dsld/${id}.json`, import.meta.url), 'utf8')))!

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
let bob: Awaited<ReturnType<typeof signUp>>
let wheyId: string, d3Id: string, mgCatalogId: string

beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  bob = await signUp('bob')
  ;[wheyId, d3Id, mgCatalogId] = await upsertSupplements(h.db, [label('258811'), label('62813'), label('204235')])
})
afterAll(() => h.close())

const D = '2026-10-06' // a Tuesday

describe('catalogue', () => {
  it('searches the catalogue and finds by barcode', async () => {
    const r = await run(alice, 'supplements.search', { q: 'whey' })
    expect(r.json.items[0].id).toBe(wheyId)
    expect(r.json.items[0].ingredients.find((i: { name: string }) => i.name === 'Protein').elementalAmount).toBe(20)
    const b = await supplementByBarcode(h.db, alice.id, '743715007291')
    expect(b?.supplement.id).toBe(mgCatalogId)
  })
  it('converts vitamin D IU (the one form-independent IU) and marks it calculated', async () => {
    const r = await run(alice, 'supplements.get', { id: d3Id })
    const d = r.json.supplement.ingredients.find((i: { nutrientCode: string }) => i.nutrientCode === 'vitamin_d')
    expect(d.amount).toBe(2000)
    expect(d.unit).toBe('IU')
    expect(d.elementalAmount).toBe(50)
    expect(d.elementalSource).toBe('calculated')
  })
  it('catalogue records are read-only', async () => {
    const r = await run(alice, 'supplements.update', { id: wheyId, name: 'x', category: 'other', form: 'other', servingQuantity: 1, servingUnit: 'g', ingredients: [] })
    expect(r.status).toBe(403)
  })
})

describe("a user's own product: compound weight vs elemental amount", () => {
  let mgId: string
  it('creates a product declared as compound weight and calculates elemental magnesium', async () => {
    const r = await run(alice, 'supplements.create', { brand: 'Burgerstein', name: 'Magnesium citrate powder', category: 'mineral', form: 'powder', servingQuantity: 3, servingUnit: 'g', ingredients: [
          { name: 'Magnesium citrate', amount: 1000, unit: 'mg', amountBasis: 'compound', compoundId: 'magnesium_citrate' },
          { name: 'Vitamin B6', amount: 1.4, unit: 'mg', amountBasis: 'nutrient', nutrientCode: 'vitamin_b6' },
          { name: 'Mystery herb', amount: 50, unit: 'mg', amountBasis: 'ingredient' },
        ] })
    expect(r.status).toBe(200)
    mgId = r.json.supplement.id
    const mg = r.json.supplement.ingredients[0]
    expect(mg.nutrientCode).toBe('magnesium')
    expect(mg.elementalAmount).toBeCloseTo(161.6, 0)
    expect(mg.elementalSource).toBe('calculated')
    expect(mg.form).toMatch(/trimagnesium dicitrate/)
  })
  it('is private', async () => {
    expect((await run(bob, 'supplements.get', { id: mgId })).status).toBe(404)
    expect((await run(bob, 'supplements.remove', { id: mgId })).status).toBe(404)
    const s = await run(bob, 'supplements.search', { q: 'magnesium' })
    expect(s.json.items.map((i: { id: string }) => i.id)).not.toContain(mgId)
  })
  it('logs an intake whose contribution uses the elemental amount', async () => {
    const r = await run(alice, 'intakes.take', { supplementId: mgId, servings: 2, date: D })
    expect(r.status).toBe(200)
    expect(r.json.intake.nutrients.magnesium).toBeCloseTo(323, 0)
    expect(r.json.intake.nutrientFlags.magnesium).toBe('calculated')
    expect(r.json.intake.nutrients.vitamin_b6).toBeCloseTo(2.8)
    expect(Object.keys(r.json.intake.nutrients)).toHaveLength(2) // the herb contributes nothing
    expect(r.json.intake.snapshot.ingredients).toHaveLength(3)
  })
})

describe('a label corrected after a dose was taken', () => {
  it('leaves the dose as it was, or works it out again when asked', async () => {
    const day = '2026-10-20'
    const product = (ingredients: object[]) => ({ name: 'Collagen', category: 'other', form: 'powder', servingQuantity: 2, servingUnit: 'scoop', ingredients })
    const made = await run(alice, 'supplements.create', product([{ name: 'per2 scoops', amount: 8.6, unit: 'g', amountBasis: 'ingredient' }]))
    const { id } = (made.json as { supplement: { id: string } }).supplement
    for (const servings of [1, 2]) await run(alice, 'intakes.take', { supplementId: id, servings, date: day, countsTowardTotals: servings === 1 })
    const protein = { name: 'Protein', amount: 7, unit: 'g', amountBasis: 'nutrient', nutrientCode: 'protein' }
    type Taken = { servings: number; nutrients: object; snapshot: { ingredients: object[] } }
    const taken = async () => ((await run(alice, 'intakes.list', { from: day, to: day })).json as { items: Taken[] }).items.sort((a, b) => a.servings - b.servings)

    expect((await run(alice, 'supplements.update', { id, ...product([protein]) })).status).toBe(200)
    expect((await taken()).map((i) => i.nutrients)).toEqual([{}, {}])
    expect((await run(alice, 'supplements.update', { id, ...product([protein]), correctTaken: true })).status).toBe(200)
    expect((await taken()).map((i) => i.nutrients)).toEqual([{ protein: 7 }, { protein: 14 }])
    expect((await taken())[0]?.snapshot.ingredients).toMatchObject([{ name: 'Protein', amount: 7 }])
    // the one kept out of the totals still is
    expect((await run(alice, 'diary.day', { date: day })).json).toMatchObject({ totals: { combined: { totals: { protein: 7 } } } })
  })
})

describe('stack, schedule and intake history', () => {
  let stackId: string
  it('schedules a supplement and tracks which doses are taken', async () => {
    const a = await run(alice, 'stack.add', { supplementId: d3Id, schedule: { times: ['08:00', '20:00'], days: [], servings: 1 }, favourite: true, addedOn: '2026-10-01' })
    expect(a.status).toBe(200)
    stackId = a.json.item.id
    const taken = (await run(alice, 'intakes.take', { supplementId: d3Id, servings: 1, date: D, scheduledTime: '08:00' })) as { json: { intake: { id: string } } }
    const s = await run(alice, 'stack.list', { date: D })
    const item = s.json.items.find((i: { id: string }) => i.id === stackId)
    expect(item.today.doses).toEqual([{ time: '08:00', servings: 1, taken: true, intakeId: taken.json.intake.id }, { time: '20:00', servings: 1, taken: false }])
    const again = await run(alice, 'intakes.take', { supplementId: d3Id, servings: 1, date: D, scheduledTime: '08:00' })
    expect(again.status).toBe(409)
  })
  it('respects weekdays', async () => {
    await run(alice, 'stack.update', { id: stackId, schedule: { times: ['08:00'], days: [1], servings: 1 } })
    const tue = await run(alice, 'stack.list', { date: D })
    expect(tue.json.items.find((i: { id: string }) => i.id === stackId).today.doses).toEqual([])
    const mon = await run(alice, 'stack.list', { date: '2026-10-05' })
    expect(mon.json.items.find((i: { id: string }) => i.id === stackId).today.doses).toHaveLength(1)
  })
  it('lists history and isolates users', async () => {
    const r = await run(alice, 'intakes.list', { from: D, to: D })
    expect(r.json.items.length).toBe(2)
    expect((await run(bob, 'intakes.list', { from: D, to: D })).json.items).toEqual([])
    expect((await run(bob, 'intakes.remove', { id: r.json.items[0].id })).status).toBe(404)
    expect((await run(bob, 'stack.update', { id: stackId, active: false })).status).toBe(404)
  })
  it('keeps the snooze lengths of each supplement, and leaves them alone in a change that does not name them', async () => {
    const kept = async () => {
      const { items } = (await run(alice, 'stack.list', { date: D })).json as { items: { id: string; snooze: number[] | null }[] }
      return items.find((i) => i.id === stackId)?.snooze
    }
    expect(await kept()).toBeNull()
    await run(alice, 'stack.update', { id: stackId, snooze: [15, 60] })
    // as an app from before the setting saves the form
    await run(alice, 'stack.update', { id: stackId, schedule: { times: ['08:00'], days: [1], servings: 1 }, favourite: true })
    expect(await kept()).toEqual([15, 60])
    await run(alice, 'stack.update', { id: stackId, snooze: [] })
    expect(await kept()).toEqual([])
    expect((await run(alice, 'stack.update', { id: stackId, snooze: [7] })).status).toBe(400)
  })
  it('is due from the day it was added, and still shows a dose logged for a day before', async () => {
    type Item = { id: string; addedOn: string; today: { doses: object[] } }
    const made = (await run(alice, 'stack.add', { supplementId: wheyId, schedule: { times: ['08:00', '20:00'], days: [], servings: 1 }, addedOn: '2026-10-10' })).json as { item: { id: string } }
    const on = async (date: string) => ((await run(alice, 'stack.list', { date })).json as { items: Item[] }).items.find((i) => i.id === made.item.id)
    expect((await on('2026-10-10'))?.today.doses).toHaveLength(2)
    expect((await on('2026-10-09'))?.today.doses).toEqual([])
    await run(alice, 'intakes.take', { supplementId: wheyId, servings: 1, date: '2026-10-09', scheduledTime: '20:00' })
    expect((await on('2026-10-09'))?.today.doses).toMatchObject([{ time: '20:00', taken: true }])
    // added again while it is there: due since the first time
    const again = (await run(alice, 'stack.add', { supplementId: wheyId, schedule: { times: ['08:00'], days: [], servings: 1 }, addedOn: '2026-10-15' })).json as { item: Item }
    expect(again.item.addedOn).toBe('2026-10-10')
    await run(alice, 'stack.remove', { id: made.item.id })
  })
  it('keeps a dose as taken when its time is changed afterwards', async () => {
    const day = '2026-10-12'
    const added = (await run(alice, 'stack.add', { supplementId: wheyId, schedule: { times: ['08:00', '20:00'], days: [], servings: 1 }, addedOn: day })).json as { item: { id: string } }
    const { id } = added.item
    const doses = async () => ((await run(alice, 'stack.list', { date: day })).json as { items: { id: string; today: { doses: { time: string; taken: boolean }[] } }[] }).items.find((i) => i.id === id)?.today.doses.map((d) => [d.time, d.taken])
    await run(alice, 'intakes.take', { supplementId: wheyId, servings: 1, date: day, scheduledTime: '08:00' })
    await run(alice, 'stack.update', { id, schedule: { times: ['09:00', '20:00'], days: [], servings: 1 } })
    expect(await doses()).toEqual([['09:00', true], ['20:00', false]])
    await run(alice, 'intakes.take', { supplementId: wheyId, servings: 1, date: day, scheduledTime: '20:00' })
    expect(await doses()).toEqual([['09:00', true], ['20:00', true]])
    await run(alice, 'stack.remove', { id })
  })
  it('leaves the evening dose open when the time of the one taken is taken away', async () => {
    const day = new Date().toISOString().slice(0, 10)
    const added = (await run(alice, 'stack.add', { supplementId: wheyId, schedule: { times: ['08:00', '20:00'], days: [], servings: 1 }, addedOn: day })).json as { item: { id: string } }
    const { id } = added.item
    await run(alice, 'intakes.take', { supplementId: wheyId, servings: 1, date: day, scheduledTime: '08:00' })
    await run(alice, 'stack.update', { id, schedule: { times: ['20:00'], days: [], servings: 1 } })
    const { items } = (await run(alice, 'stack.list', { date: day })).json as { items: { id: string; today: { doses: object[] } }[] }
    expect(items.find((i) => i.id === id)?.today.doses).toEqual([{ time: '20:00', servings: 1, taken: false }])
    await run(alice, 'stack.remove', { id })
  })
  it('feeds the supplements ring: doses taken against doses due, from the day it joined the stack', async () => {
    const today = new Date().toISOString().slice(0, 10)
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
    await run(bob, 'stack.add', { supplementId: d3Id, schedule: { times: ['08:00', '20:00'], days: [], servings: 1 }, addedOn: today })
    await run(bob, 'intakes.take', { supplementId: d3Id, servings: 1, date: today, scheduledTime: '08:00' })
    const [y, t] = await rings(h.db, await userOf(bob), yesterday, today)
    expect(y.targets.supplements).toBeUndefined()
    expect(t).toMatchObject({ values: { supplements: 1 }, targets: { supplements: 2 } })
  })
})

describe('supplements in daily totals', () => {
  it('adds supplement nutrients to the combined total, not to food totals', async () => {
    await run(bob, 'intakes.take', { supplementId: wheyId, servings: 1, date: D })
    const d = await run(bob, 'diary.day', { date: D })
    expect(d.json.totals.food.totals.protein).toBeUndefined()
    expect(d.json.totals.supplements.totals.protein).toBe(20)
    expect(d.json.totals.combined.totals.protein).toBe(20)
    expect(d.json.totals.combined.totals.energy).toBe(90)
  })
  it('an intake marked as not counting stays out of the totals', async () => {
    await run(bob, 'intakes.take', { supplementId: wheyId, servings: 1, date: '2026-10-07', countsTowardTotals: false })
    const d = await run(bob, 'diary.day', { date: '2026-10-07' })
    expect(d.json.totals.combined.totals.protein).toBeUndefined()
    expect(d.json.supplementIntakes).toHaveLength(1)
  })
  it('warns when the same product is logged as food and as a supplement', async () => {
    const whey = await run(bob, 'supplements.get', { id: wheyId })
    const barcode = whey.json.supplement.barcode
    const [f] = await upsertFoods(h.db, [{
      source: 'off', sourceId: barcode, name: 'Whey isolate', brand: 'Biochem', category: null, barcode, barcodeAliases: [barcode], basisUnit: 'g',
      nutrients: { energy: 340, protein: 76 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null,
      ingredientsText: null, imageUrl: null, imageLicense: null, license: 'ODbL-1.0', attribution: 'OFF', sourceUrl: null, language: null, qualityFlags: [], sourceUpdatedAt: null,
    }])
    await run(bob, 'diary.add', { date: D, mealSlot: 'snacks', foodId: f.id, amount: 26, unit: 'g' })
    const d = await run(bob, 'diary.day', { date: D })
    expect(d.json.possibleDoubleCount).toHaveLength(1)
  })
})

describe('search keys of supplements stored before the đ fold', () => {
  it('migration 0018 repairs them, so "dau ca" finds "Dầu cá"', async () => {
    await h.db.update(supplements).set({ name: 'Dầu cá Omega 3', searchText: 'au ca omega 3' }).where(eq(supplements.id, wheyId))
    await runMigration(h.db, '0018_search_text_fold_d.sql')
    const r = await run(alice, 'supplements.search', { q: 'dau ca' })
    expect(r.json.items.map((x: { id: string }) => x.id)).toContain(wheyId)
  })
})

describe('search keys of supplements stored before Han characters were kept', () => {
  it('migration 0019 repairs them, folding the Latin part the same way', async () => {
    await h.db.update(supplements).set({ name: '鱼油 Omega 3 Müsli', searchText: 'omega 3' }).where(eq(supplements.id, wheyId))
    await runMigration(h.db, '0019_search_text_han.sql')
    const r = await run(alice, 'supplements.search', { q: '鱼油' })
    expect(r.json.items.map((x: { id: string }) => x.id)).toContain(wheyId)
    const [row] = await h.db.select({ s: supplements.searchText }).from(supplements).where(eq(supplements.id, wheyId))
    expect(row.s).toBe('鱼油 omega 3 musli biochem')
  })
})
