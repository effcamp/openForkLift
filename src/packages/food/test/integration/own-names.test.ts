// Names of one's own for a food (#576): what finds it by them, for whom, and what they go along with.
import type { FoodOp } from '@forklift/contract/food/ops'
import { NAME_LENGTH, NAMES_PER_FOOD } from '@forklift/core/food-names'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { upsertFoods } from '@/modules/foods/service'
import { splitMeal } from '@/modules/foods/match'
import { clientToday } from '@/server/today'
import type { NormalizedFood } from '@/modules/sources/types'
import { ask as askAs, exportedJson, freshDb, run, signUp, type Person } from '../helpers'

let h: Awaited<ReturnType<typeof freshDb>>
let ann: Person
let ben: Person
const ids: Record<string, string> = {}
const base = (sourceId: string, name: string, o: Partial<NormalizedFood> = {}): NormalizedFood => ({
  source: 'usda', sourceId, name, brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g',
  nutrients: { energy: 100, protein: 5 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null,
  ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'USDA', sourceUrl: null, language: 'en',
  qualityFlags: [], sourceUpdatedAt: null, ...o,
})

beforeAll(async () => {
  h = await freshDb()
  const list = [
    base('chick', 'Chickpeas, mature seeds, raw'),
    base('can', 'Pois chiches', { source: 'off', brand: 'Exemple', language: 'fr' }),
    base('big', 'Gros pois chiches big', { source: 'off', brand: 'Autre', language: 'fr' }),
    base('egg', 'Egg, whole, raw'),
    base('soup', 'Huhn mit Reis', { language: 'de' }),
    base('breast', 'Chicken, breast, raw'),
    base('rice', 'Rice, white, dry'),
    base('cooked', 'Rice, white, cooked'),
    base('mac', 'Pasta dinner'),
  ]
  for (const f of await upsertFoods(h.db, list)) ids[f.sourceId] = f.id
})
beforeEach(async () => {
  ann = await signUp('ann')
  ben = await signUp('ben')
})
afterAll(() => h.close())

const ask = <K extends FoodOp>(op: K, input: object = {}, who = ann) => askAs(who, op, input)
const call = (food: string, names: string[], who = ann) => ask('foodNames.set', { foodId: ids[food] ?? food, names }, who)
const search = async (q: string, who = ann, more = {}) => (await ask('foods.search', { q, ...more }, who)).items
const first = async (q: string, who = ann) => {
  const [f] = await search(q, who)
  return f && [f.name, f.called ?? null]
}
const line = async (text: string, who = ann) => {
  const [l] = (await ask('foods.describe', { text }, who)).items
  return [l.food?.name, l.called ?? null]
}

describe('finding a food by a name of one’s own', () => {
  it('goes ahead of what the catalogue calls so, and says by which name', async () => {
    expect(await first('chickpeas')).toEqual(['Chickpeas, mature seeds, raw', null])
    expect(await call('can', ['Chickpeas', 'Garbanzos'])).toEqual({ names: ['Chickpeas', 'Garbanzos'] })
    const found = await search('CHICKPEA')
    expect(found.slice(0, 2).map((f) => [f.name, f.called])).toEqual([['Pois chiches', 'Chickpeas'], ['Chickpeas, mature seeds, raw', null]])
    expect(await first('garbanzo')).toEqual(['Pois chiches', 'Garbanzos'])
    expect(await first('chick')).toEqual(['Pois chiches', 'Chickpeas']) // while it is typed
    expect((await search('pois chiches')).map((f) => f.name)).toContain('Pois chiches')
    // off the first page, and with the other order
    expect((await search('chickpeas', ann, { page: 2, pageSize: 1 })).map((f) => f.name)).toEqual(['Chickpeas, mature seeds, raw'])
    expect((await search('garbanzos', ann, { sort: 'protein' })).map((f) => f.name)[0]).toBe('Pois chiches')
  })

  it('is for the one who gave it alone', async () => {
    await call('can', ['Chickpeas', 'secret stash'])
    expect(await first('chickpeas', ben)).toEqual(['Chickpeas, mature seeds, raw', null])
    expect(await search('secret stash', ben)).toEqual([])
    expect(await line('secret stash', ben)).toEqual([undefined, null])
    expect(await ask('foodNames.list', {}, ben)).toEqual({ items: [] })
    // what they log of it is by its real name, for both
    const eaten = { date: clientToday(null), mealSlot: 'lunch', foodId: ids.can, amount: 100, unit: 'g' }
    for (const who of [ann, ben]) expect((await ask('diary.add', eaten, who)).entry.name).toBe('Pois chiches')
    expect(JSON.stringify(await ask('diary.day', { date: clientToday(null) }, ben))).not.toContain('Chickpeas')
    expect(JSON.stringify([await ask('foods.get', { id: ids.can }, ben), await ask('foods.details', { id: ids.can }, ben), await exportedJson(ben)])).not.toContain('secret stash')
    // and theirs for the same food are their own
    await call('can', ['ben’s'], ben)
    expect((await ask('foodNames.list')).items).toEqual([{ foodId: ids.can, names: ['Chickpeas', 'secret stash'], name: 'Pois chiches', brand: 'Exemple' }])
  })

  it('a food only its maker sees can’t be named by another, nor is it found for them', async () => {
    const { food } = await ask('foods.create', { copyOf: ids.egg, name: 'Egg, whole, raw', basisUnit: 'g', nutrients: { energy: 150 }, servings: [] })
    expect((await run(ben, 'foodNames.set', { foodId: food.id, names: ['mine'] })).status).toBe(404)
    expect((await run(ben, 'foodNames.set', { foodId: crypto.randomUUID(), names: ['mine'] })).status).toBe(404)
  })

  it('in a line of a meal or a recipe only the whole name counts, and then before all else', async () => {
    await call('soup', ['chicken soup'])
    expect(await line('200 g chicken')).toEqual(['Chicken, breast, raw', null])
    expect(await line('200 g Chicken Soup')).toEqual(['Huhn mit Reis', 'chicken soup'])
    // also when they eat the soup, and when the catalogue has nothing
    await ask('diary.add', { date: clientToday(null), mealSlot: 'lunch', amount: 100, unit: 'g', sourceKind: 'search', foodId: ids.soup })
    expect(await line('200 g chicken')).toEqual(['Chicken, breast, raw', null])
    await call('mac', ['quxburger', 'нутелла'])
    expect(await line('100 g qux')).toEqual([undefined, null])
    expect(await line('100 g нут')).toEqual([undefined, null])
    expect(await line('100 g нутелла')).toEqual(['Pasta dinner', 'нутелла'])
    // what a line remarks is not what it is
    expect(await line('200 g chicken (not soup)')).toEqual(['Chicken, breast, raw', null])
    expect((await ask('recipes.import', { text: '200 g chicken, for the soup' })).ingredients[0].food?.name).toBe('Chicken, breast, raw')
    // "rice" on a plate is cooked, unless they said which one is their rice
    expect(await line('150 g rice')).toEqual(['Rice, white, cooked', null])
    await call('rice', ['rice'])
    expect(await line('150 g rice')).toEqual(['Rice, white, dry', 'rice'])
    const draft = await ask('recipes.import', { text: '100 g chicken soup\n50 g rice' })
    expect(draft.ingredients.map((i) => [i.food?.name, i.called])).toEqual([['Huhn mit Reis', 'chicken soup'], ['Rice, white, dry', 'rice']])
  })

  it('reads a name with “and” or a word like “fresh” in it as one food', async () => {
    await call('mac', ['mac and cheese', 'fresh salsa'])
    const { items } = await ask('foods.describe', { text: '2 eggs and 300 g Mac  and Cheese' })
    expect(items.map((l) => [l.line, l.food?.name])).toEqual([['2 eggs', 'Egg, whole, raw'], ['300 g Mac and Cheese', 'Pasta dinner']])
    expect(await line('30 g fresh salsa')).toEqual(['Pasta dinner', 'fresh salsa'])
  })

  it('two foods with the same name: both are listed, the one eaten more first, and a line names the other', async () => {
    await call('can', ['chickpeas'])
    await call('big', ['Chickpeas'])
    expect((await search('chickpeas')).slice(0, 2).map((f) => f.name).sort()).toEqual(['Gros pois chiches big', 'Pois chiches'])
    await ask('diary.add', { date: clientToday(null), mealSlot: 'lunch', foodId: ids.big, amount: 100, unit: 'g' })
    expect(await first('chickpeas')).toEqual(['Gros pois chiches big', 'Chickpeas'])
    const [l] = (await ask('foods.describe', { text: '100 g chickpeas' })).items
    expect([l.food?.id, l.sameName]).toEqual([ids.big, [{ id: ids.can, name: 'Pois chiches', brand: 'Exemple', called: 'chickpeas' }]])
    // a word of the food itself tells them apart
    await call('can', ['chickpeas', 'garbanzos'])
    expect(await line('100 g garbanzos')).toEqual(['Pois chiches', 'garbanzos'])
    expect(await line('100 g big chickpeas')).toEqual(['Gros pois chiches big', 'Chickpeas'])
  })

  it('finds a name in letters the catalogue’s names are not kept in', async () => {
    await call('can', ['нут'])
    expect((await search('Нут')).map((f) => f.name)).toEqual(['Pois chiches'])
    expect(await line('100 g нут')).toEqual(['Pois chiches', 'нут'])
  })
})

describe('keeping the names', () => {
  it('tidies them, and refuses what is none, too many or too long', async () => {
    expect(await call('can', [' Chick  peas ', 'CHICK PEAS', 'Pois'])).toEqual({ names: ['Chick peas', 'Pois'] })
    const refused = async (names: string[]) => (await run(ann, 'foodNames.set', { foodId: ids.can, names })).status
    expect(await refused(Array.from({ length: NAMES_PER_FOOD + 1 }, (_, i) => `n${i}`))).toBe(400)
    expect(await refused(['x'.repeat(NAME_LENGTH + 1)])).toBe(400)
    for (const bad of ['a, b', 'a\nb', '  ', '!!!']) expect(await refused([bad])).toBe(400)
    expect(await refused(Array.from({ length: NAMES_PER_FOOD }, (_, i) => `${i}`.repeat(NAME_LENGTH)))).toBe(200)
    expect(await call('can', [])).toEqual({ names: [] })
    expect((await ask('foodNames.list')).items).toEqual([])
  })

  it('move along with a correction, and come back when it is deleted', async () => {
    await call('can', ['chickpeas'])
    const { food } = await ask('foods.create', { copyOf: ids.can, name: 'Pois chiches', basisUnit: 'g', nutrients: { energy: 120 }, servings: [] })
    expect((await ask('foodNames.list')).items).toMatchObject([{ foodId: food.id, names: ['chickpeas'] }])
    expect((await search('chickpeas'))[0]).toMatchObject({ id: food.id, called: 'chickpeas' })
    // a phone that did not hear of the version still names the original
    await call('can', ['chickpeas', 'the can'])
    expect((await ask('foodNames.list')).items).toMatchObject([{ foodId: food.id, names: ['chickpeas', 'the can'] }])
    await ask('foods.remove', { id: food.id })
    expect((await ask('foodNames.list')).items).toMatchObject([{ foodId: ids.can, names: ['chickpeas', 'the can'] }])
  })

  it('rest while the food is hidden as a duplicate', async () => {
    await call('can', ['chickpeas'])
    await call('big', ['chickpeas'])
    await ask('foods.markDuplicate', { id: ids.can, duplicateOf: ids.big })
    expect((await ask('foodNames.list')).items).toMatchObject([{ foodId: ids.big }])
    expect((await ask('foods.describe', { text: '100 g chickpeas' })).items[0]).toMatchObject({ food: { id: ids.big }, sameName: [] })
    await ask('foods.markDuplicate', { id: ids.can, duplicateOf: null })
    expect((await ask('foodNames.list')).items).toHaveLength(2)
  })

  it('go with a food of one’s own that is deleted, and are in the export', async () => {
    const { food } = await ask('foods.create', { name: 'Granola', basisUnit: 'g', nutrients: { energy: 400 }, servings: [] })
    await call(food.id, ['crunch'])
    await call(food.id, ['ben’s crunch'], ben)
    expect(await exportedJson(ann)).toMatchObject({ foodNames: [{ foodId: food.id, names: ['crunch'] }] })
    await ask('foods.remove', { id: food.id })
    for (const who of [ann, ben]) expect((await ask('foodNames.list', {}, who)).items).toEqual([])
  })
})

describe('an assistant names a food', () => {
  const write = (o: object, who = ann) => run(who, 'foods.write', { what: 'names', foodId: ids.can, ...o })
  const shown = (o: object) => ask('foods.write', { what: 'names', foodId: ids.can, dryRun: true, ...o })

  it('shows it first, saves that, and nothing else', async () => {
    await call('big', ['chickpeas'])
    const p = await shown({ add: ['Chickpeas', 'garbanzos'] })
    expect(p).toMatchObject({ used: [], names: { before: [], after: ['Chickpeas', 'garbanzos'], same: [{ id: ids.big, called: 'chickpeas' }] } })
    expect((await ask('foodNames.list')).items).toHaveLength(1)
    expect((await write({ add: ['other'], digest: p.digest })).status).toBe(409)
    expect((await write({ add: ['Chickpeas', 'garbanzos'], digest: p.digest })).status).toBe(200)
    const q = await shown({ add: ['pois'], remove: ['GARBANZOS'] })
    expect(q.names).toMatchObject({ before: ['Chickpeas', 'garbanzos'], after: ['Chickpeas', 'pois'] })
    // changed in the app in between
    await call('can', ['Chickpeas'])
    expect((await write({ add: ['pois'], remove: ['GARBANZOS'], digest: q.digest })).status).toBe(404)
    const last = await shown({ remove: ['chickpeas'] })
    expect((await write({ remove: ['chickpeas'], digest: last.digest })).status).toBe(200)
    expect((await ask('foodNames.list')).items).toMatchObject([{ foodId: ids.big }])
  })

  it('refuses a name that is not there, one that is, and too many', async () => {
    await call('can', Array.from({ length: NAMES_PER_FOOD }, (_, i) => `name ${i}`))
    const code = async (o: object) => {
      const r = await write({ dryRun: true, ...o })
      return [r.status, (r.json as { error: { code: string } }).error.code]
    }
    expect(await code({ remove: ['nope'] })).toEqual([404, 'not_found'])
    expect(await code({ add: ['NAME 1'] })).toEqual([422, 'no_change'])
    expect(await code({ add: ['one more'] })).toEqual([422, 'too_many'])
    expect((await write({ dryRun: true })).status).toBe(400)
  })
})

describe('a meal in words', () => {
  it('is parted at “and”, but not inside a name, whatever its accents', () => {
    const names = ['jambon et purée', 'mac and cheese', 'mac and cheese and ham']
    expect(splitMeal('200 g Jambon et puree et 2 oeufs', names)).toEqual(['200 g Jambon et puree', '2 oeufs'])
    expect(splitMeal('mac and  cheese and ham and a banana', names)).toEqual(['mac and cheese and ham', 'a banana'])
    expect(splitMeal('smac and cheese', names)).toEqual(['smac', 'cheese'])
    expect(splitMeal('mac, and cheese', names)).toEqual(['mac', 'cheese'])
  })
})
