// What an assistant writes about a food for this person (ops 'foods.write'): a food of their own, a correction,
// a portion, what a cup of it weighs, or names of their own for it. Shown first, then saved as it was shown. The writing is the app's own
// (service.ts, servings.ts, volume.ts, names.ts); this file puts a change together with what stays, refuses values no food
// has, names the odd ones, and says what a change does to the recipes and saved meals the food is in.
import { eq } from 'drizzle-orm'
import type { z } from 'zod'
import { KJ_PER_KCAL } from '@forklift/core/food-prefs'
import { weighed } from '@forklift/core/food-volume'
import { nameKey } from '@forklift/core/food-names'
import { heavierThan, partsOver } from '@forklift/core/label-sums'
import type { writeFoodInput } from '@forklift/contract/food/schemas'
import type { FoodCheck } from '@forklift/contract/food/types'
import type { Db } from '@/db'
import { foods } from '@/db/schema'
import { energyLooksInconsistent, implausible, nutrientsFor, scaleNutrients } from '@/lib/nutrients/calc'
import { isNutrientCode, NUTRIENT_BY_CODE, type NutrientCode, type NutrientFlags, type NutrientMap } from '@/lib/nutrients/registry'
import { HttpError } from '@/server/http'
import { digestOf, inOrder, savedOrShown } from '@/server/preview'
import type { User } from '@/server/user'
import { listSavedMeals } from '../diary/service'
import { basisFromSnapshot, snapshotFromFood } from '../diary/snapshot'
import { listRecipes } from '../recipes/service'
import { contributeFood, findDuplicates, foodDto, getFood, updateContribution, type Food } from './service'
import { heldNames, sameNames, setNames } from './names'
import { addMyServing, listMyServings } from './servings'
import { standsFor } from './version'
import { setVolumeWeight, volumeWeightOf } from './volume'

type Input = z.infer<typeof writeFoodInput>
type Of<W extends Input['what']> = Extract<Input, { what: W }>
type Values = Of<'food'>['values']
interface Sum { nutrients: NutrientMap; flags: NutrientFlags }
interface Use extends Sum { kind: 'recipe' | 'savedMeal'; id: string; name: string }

/** The food an id is about for this person, held until the save is done so that nobody edits it in between. */
async function heldFood(tx: Db, userId: string, id: string): Promise<Food> {
  await getFood(tx, userId, id) // 404 unless this person can see it
  const hold = (one: string) => tx.select({ id: foods.id }).from(foods).where(eq(foods.id, one)).for('update')
  // held first and read after, so that what is read is what the save goes by
  await hold(id)
  const own = await standsFor(tx, userId, id)
  if (own !== id) await hold(own)
  return getFood(tx, userId, own)
}

/** This person's recipes (a serving) and saved meals (whole) that have one of these foods in them. */
async function usesOf(tx: Db, userId: string, ids: readonly (string | null)[]): Promise<Use[]> {
  const has = (list: { foodId: string | null; snapshot: { foodId?: string | null } }[]) =>
    list.some((i) => ids.includes(i.foodId ?? i.snapshot.foodId ?? ''))
  const recipes = (await listRecipes(tx, userId)).filter((r) => has(r.ingredients))
  const meals = (await listSavedMeals(tx, userId)).filter((m) => has(m.items))
  return [
    ...recipes.map((r) => ({ kind: 'recipe' as const, id: r.id, name: r.name, nutrients: r.nutrition.perServing, flags: r.nutrition.flags })),
    ...meals.map((m) => ({ kind: 'savedMeal' as const, id: m.id, name: m.name, nutrients: m.totals.totals, flags: m.totals.flags })),
  ]
}

/** The nutrients per 100: those given, worked out from the amount they are for, over the ones the food had. */
function nutrientsOf(values: NonNullable<Values>, had: NutrientMap): NutrientMap {
  const given = Object.entries(values.nutrients)
  const odd = given.find(([code]) => !isNutrientCode(code))
  if (odd) throw new HttpError(400, 'invalid_input', `There is no nutrient "${odd[0]}"`)
  const known = given.flatMap(([code, v]) => (v === null ? [] : [[code, v] as const]))
  const kept = Object.entries(had).filter(([code]) => !(code in values.nutrients))
  return { ...Object.fromEntries(kept), ...scaleNutrients(Object.fromEntries(known), 100 / values.amount) }
}

const IN_G = { g: 1, mg: 1e-3, µg: 1e-6, kcal: 0 }
/** Whether one nutrient alone weighs more than this: 100 000 mg of sodium. */
const oneOver = (n: NutrientMap, grams: number) =>
  Object.entries(n).some(([code, v]) => v * IN_G[NUTRIENT_BY_CODE[code as NutrientCode].unit] > grams)

/** Refuses what no food has in 100 g: kJ given as kcal, or the values of a whole pack. */
function refuseImpossible(n: NutrientMap, unit: 'g' | 'ml') {
  const energy = n.energy ?? 0
  if (energy > 900)
    throw new HttpError(422, 'implausible', `Nothing was saved: that is ${Math.round(energy)} kcal in 100 ${unit}, and no food has more than 900. Is it in kJ, or for more than the amount given?`)
  // 100 ml can weigh more than 100 g, as honey does, but nothing edible weighs three times that (core/food-volume.ts)
  if (unit === 'g' ? oneOver(n, 100) || heavierThan(n, 100) : oneOver(n, 300))
    throw new HttpError(422, 'implausible', `Nothing was saved: that is more in 100 ${unit} than 100 ${unit} of food weighs. Are the values for a larger amount, such as the whole pack, or is one in mg and not in g?`)
}

function checksOf(n: NutrientMap): FoodCheck[] {
  const off = energyLooksInconsistent(n)
  const kj = off && !energyLooksInconsistent({ ...n, energy: (n.energy ?? 0) / KJ_PER_KCAL })
  return [
    ...(off ? [kj ? 'energy_looks_like_kj' as const : 'energy_inconsistent' as const] : []),
    ...(implausible(n) ? ['implausible' as const] : []),
    ...(partsOver(n).length ? ['parts_over' as const] : []),
  ]
}

/** What is said, or else what was there: null says there is none. */
const orElse = <T>(said: T | null | undefined, was: T | null | undefined) => (said === undefined ? was : said)

/** What the values are for: the unit given, or the one the food has. */
function unitOf({ values }: Of<'food'>, before: Food | null): 'g' | 'ml' {
  const unit = values?.unit ?? before?.basisUnit
  if (unit === 'serving')
    throw new HttpError(422, 'per_serving', 'The values of this food are for a serving of unknown size: give its values, and how many g or ml they are for')
  if (!unit) throw new HttpError(400, 'invalid_input', 'A new food needs its values')
  return unit
}

/** The portions a food has, as they are sent: those of a size in g or ml. */
const portionsIn = (food: Food | null) =>
  (food?.servings ?? []).flatMap((s) => (s.unit === 'serving' ? [] : { label: s.label, quantity: s.quantity, unit: s.unit }))

/** The whole food as the app sends one: what is given, and the rest as it was. */
function bodyOf(input: Of<'food'>, before: Food | null) {
  const name = input.name ?? before?.name
  if (!name) throw new HttpError(400, 'invalid_input', 'A new food needs a name')
  const basisUnit = unitOf(input, before)
  // values per 100 g say nothing about 100 ml: those not given are not known any more
  const had = before?.basisUnit === basisUnit ? before.nutrients : {}
  const nutrients = input.values ? nutrientsOf(input.values, had) : had
  if (input.values) refuseImpossible(nutrients, basisUnit)
  return {
    name,
    brand: orElse(input.brand, before?.brand),
    barcode: orElse(input.barcode, before?.barcode),
    category: before?.category,
    basisUnit,
    nutrients,
    servings: input.servings ?? portionsIn(before),
    packageQuantity: orElse(input.packageQuantity, before?.packageUnit === basisUnit ? before.packageQuantity : null),
  }
}

/** Everything of a food that a correction can change. */
const values = (f: Omit<Food, 'searchText' | 'sameAs' | 'popularity' | 'importRunId'>) =>
  [f.name, f.brand, f.barcode, f.basisUnit, inOrder(f.nutrients), f.servings.map((s) => [s.label, s.quantity, s.unit]), f.packageQuantity, f.packageUnit]

const nothingElse = { checks: [] as FoodCheck[], alike: [] as Food[], portion: null, volume: null, names: null }

async function writeOne(tx: Db, user: User, input: Of<'food'>, before: Food | null) {
  // one they added is there for everybody to log, and only theirs to change
  if (before?.source === 'user' && before.createdBy !== user.id)
    throw new HttpError(404, 'not_found', 'Another person on this server added this food, so only they can change it. Create one of your own instead')
  const body = bodyOf(input, before)
  const food = before?.source === 'user'
    ? await updateContribution(tx, user, before.id, body)
    : await contributeFood(tx, user, { ...body, copyOf: before?.id })
  // a version that corrects nothing would only stop following the catalogue
  if (before && digestOf(values(before)) === digestOf(values(food))) throw new HttpError(422, 'no_change', 'Nothing to change: that is what this food says already')
  return { ...nothingElse, food, checks: checksOf(food.nutrients), alike: before ? [] : await findDuplicates(tx, user.id, food.id) }
}

async function writePortion(tx: Db, user: User, { label, quantity, unit }: Of<'portion'>, food: Food) {
  const before = (await listMyServings(tx, user.id, food.id)).find((s) => s.label === label) ?? null
  const now = await addMyServing(tx, user.id, { foodId: food.id, label, quantity, unit })
  const { nutrients } = nutrientsFor(basisFromSnapshot(snapshotFromFood(food)), { amount: quantity, unit })
  return { ...nothingElse, food, portion: { now, before, nutrients } }
}

async function writeVolume(tx: Db, user: User, { amount, unit, grams }: Of<'volume'>, food: Food) {
  const density = await setVolumeWeight(tx, user.id, { foodId: food.id, amount, unit, grams })
  if (density === null) throw new HttpError(422, 'implausible_weight', 'No food weighs that')
  const { nutrients } = nutrientsFor(basisFromSnapshot(snapshotFromFood({ ...food, density })), { amount, unit })
  return { ...nothingElse, food, volume: { density, before: food.density, nutrients } }
}

async function writeNames(tx: Db, user: User, { add, remove }: Of<'names'>, food: Food) {
  const before = await heldNames(tx, user.id, food.id)
  const gone = remove.map(nameKey)
  const missing = remove.filter((n) => !before.some((b) => nameKey(b) === nameKey(n)))
  if (missing.length)
    throw new HttpError(404, 'not_found', `This food has no name "${missing.join('", "')}" of yours: ${before.length ? `it has "${before.join('", "')}"` : 'it has none'}`)
  const after = await setNames(tx, user.id, { foodId: food.id, names: [...before.filter((b) => !gone.includes(nameKey(b))), ...add] })
  if (digestOf(before) === digestOf(after)) throw new HttpError(422, 'no_change', `Nothing to change: it is called "${before.join('", "')}" already`)
  return { ...nothingElse, food, names: { before, after, same: await sameNames(tx, user.id, food.id, after) } }
}

async function write(tx: Db, user: User, input: Input) {
  const id = input.what === 'food' ? input.id : input.foodId
  const stored = id ? await heldFood(tx, user.id, id) : null
  // as this person measures it: their own answer for a cup counts
  const measured = stored && weighed(stored, await volumeWeightOf(tx, user.id, stored.id))
  const ids = stored ? [stored.id, stored.copyOf] : []
  // what somebody calls it changes no number
  const was = stored && input.what !== 'names' ? await usesOf(tx, user.id, ids) : []

  let done
  if (input.what === 'food') done = await writeOne(tx, user, input, stored)
  else if (!measured) throw new HttpError(400, 'invalid_input', 'Say which food')
  else if (input.what === 'names') done = await writeNames(tx, user, input, measured)
  else done = input.what === 'portion' ? await writePortion(tx, user, input, measured) : await writeVolume(tx, user, input, measured)

  const now = new Map((was.length ? await usesOf(tx, user.id, [...ids, done.food.id]) : []).map(({ id: of, nutrients, flags }) => [of, { nutrients, flags }]))
  const used = was.map(({ nutrients, flags, ...u }) => ({ ...u, before: { nutrients, flags }, after: now.get(u.id) ?? { nutrients, flags } }))
  return { ...done, food: foodDto(done.food), before: stored && foodDto(stored), alike: done.alike.map(foodDto), used }
}

type Done = Awaited<ReturnType<typeof write>>
/** What a person sees before they agree, and the food it is a change of: one edited since gives another. */
const shown = ({ food, before, checks, alike, portion, volume, names, used }: Done) =>
  digestOf([
    before && [before.id, before.updatedAt, before.density],
    values(food),
    checks,
    alike.map((f) => f.id),
    portion && [portion.now, portion.before].map((s) => s && [s.label, s.quantity, s.unit]),
    portion && inOrder(portion.nutrients),
    volume && [volume.density, volume.before, inOrder(volume.nutrients)],
    names && [names.before, names.after, names.same.map((f) => [f.id, f.called])],
    used.map((u) => [u.id, u.name, ...[u.before, u.after].flatMap((s) => [inOrder(s.nutrients), inOrder(s.flags)])]),
  ])

/** A dry run answers what a save would store and change; a save needs that dry run's digest. */
export async function writeFood(db: Db, user: User, input: Input) {
  return savedOrShown(db, input.dryRun, async (tx) => {
    const done = await write(tx, user, input)
    const digest = shown(done)
    if (!input.dryRun && input.digest !== digest) throw new HttpError(409, 'changed', 'This food, or something it is in, has changed since')
    return { ...done, digest }
  })
}
