/* What a scoped token reads and writes of the food (`tokenFood.*`): the MCP server's food tools. Each
   procedure runs the operation the app's own `food.*` one runs (food/router.ts) and answers the part
   of it a token may have. The token needs the category `nutrition`.

   Some of nutrition's answers carry what other categories cover: the day's note, the weight the
   check-in works from, the lifts beside it. So an answer is built field by field here, never passed
   through: a field added to an operation later stays out until somebody lists it. The person's sex,
   age and height are never in one. */
import { allows } from '../tokens.ts'
import type { Scopes } from '../tokens.ts'
import { router, tokenProcedure } from './init.ts'
import {
  dayInput,
  describeInput,
  entryIdInput,
  foodWeightInput,
  logMealInput,
  rangeSchema,
  recipeIdInput,
  searchFoodsInput,
  updateEntryInput,
  writeFoodInput,
  writeRecipeInput
} from '@forklift/contract/food/schemas'
import type { FoodOps } from '@forklift/contract/food/ops'
import type { FoodNames, SameName } from '@forklift/contract/food/types'

type Out<K extends keyof FoodOps> = FoodOps[K]['out']
type Entry = Out<'diary.add'>['entry']
type Food = Out<'foods.get'>['food']
type Holds = Scopes

/** What the person calls foods, by their ids: the first of their names, which is the one the app shows them. */
type OwnNames = ReadonlyMap<string, string>
const ownNames = ({ items }: { items: FoodNames[] }): OwnNames =>
  new Map(items.flatMap(f => (f.names[0] ? [[f.foodId, f.names[0]] as const] : [])))
const ownName = (own: OwnNames, foodId: string | null | undefined) => (foodId && own.get(foodId)) || null

const entry = (e: Entry, own: OwnNames) => ({
  id: e.id,
  date: e.date,
  mealSlot: e.mealSlot,
  foodId: e.foodId,
  recipeId: e.recipeId,
  name: e.name,
  ownName: ownName(own, e.foodId),
  brand: e.brand,
  amount: e.amount,
  unit: e.unit,
  /** The food's portions, to say what `serving:<id>` is. */
  servings: e.snapshot.servings ?? [],
  nutrients: e.nutrients,
  flags: e.nutrientFlags,
  estimated: e.estimated ?? false
})
const part = (i: { name: string; foodId: string | null; amount: number; unit: string }, own: OwnNames) => ({
  name: i.name,
  ownName: ownName(own, i.foodId),
  amount: i.amount,
  unit: i.unit
})
const recipe = (r: Out<'recipes.get'>['recipe'], own: OwnNames) => ({
  id: r.id,
  name: r.name,
  servings: r.servings,
  ingredients: r.ingredients.map(i => part(i, own)),
  perServing: r.nutrition.perServing,
  flags: r.nutrition.flags
})
/** The same whole: `foodId` is what a food had that was deleted since; the recipe keeps its copy, by that id. */
const fullRecipe = (r: Out<'recipes.get'>['recipe'], mine: Out<'servings.list'>['items'], own: OwnNames) => ({
  id: r.id,
  name: r.name,
  servings: r.servings,
  cookedWeightG: r.cookedWeightG,
  ingredients: r.ingredients.map(i => {
    const foodId = i.foodId ?? i.snapshot.foodId ?? null
    return {
      foodId,
      name: i.name,
      ownName: ownName(own, foodId),
      brand: i.brand,
      amount: i.amount,
      unit: i.unit,
      servings: portions(foodId, i.snapshot.servings ?? [], mine)
    }
  }),
  weightG: r.nutrition.weightG,
  total: r.nutrition.total,
  perServing: r.nutrition.perServing,
  flags: r.nutrition.flags
})
const written = (w: Out<'recipes.write'>, mine: Out<'servings.list'>['items'], own: OwnNames) => ({
  lines: w.lines.map(l => ({
    text: l.text,
    food: l.food && {
      id: l.food.id,
      name: l.food.name,
      ownName: ownName(own, l.food.id),
      brand: l.food.brand,
      servings: l.food.servings
    },
    amount: l.amount,
    unit: l.unit,
    equivalent: l.equivalent,
    nutrients: l.nutrients,
    problem: l.problem,
    called: l.called ?? null,
    sameName: sameName(l.sameName ?? [])
  })),
  recipe: w.recipe && fullRecipe(w.recipe, mine, own),
  before: w.before && fullRecipe(w.before, mine, own),
  digest: w.digest
})
const sum = (t: { totals: Entry['nutrients']; flags: Entry['nutrientFlags'] }) => ({
  nutrients: t.totals,
  flags: t.flags
})
/** A food's portions, and those the person named themselves ("my scoop"), kept beside the catalogue. */
const portions = (foodId: string | null, own: Food['servings'], mine: Out<'servings.list'>['items']) => [
  ...own,
  ...mine
    .filter(m => m.foodId === foodId && !own.some(s => s.id === m.id))
    .map(m => ({ id: m.id, label: m.label, quantity: m.quantity, unit: m.unit }))
]
const food = (f: Food, mine: Out<'servings.list'>['items'], own: OwnNames) => ({
  id: f.id,
  name: f.name,
  ownName: ownName(own, f.id),
  brand: f.brand,
  source: f.source,
  category: f.category ?? null,
  basisUnit: f.basisUnit,
  nutrients: f.nutrients,
  servings: portions(f.id, f.servings, mine),
  defaultServingId: f.defaultServingId,
  last: f.last ? { amount: f.last.amount, unit: f.last.unit } : null,
  /** The person's own name for it that a search found it by. */
  called: f.called ?? null
})
const sameName = (list: SameName[]) => list.map(f => ({ id: f.id, name: f.name, brand: f.brand, called: f.called }))

/** A food as it is changed: with what a list of foods leaves out. */
const wholeFood = (f: Food) => ({
  id: f.id,
  name: f.name,
  brand: f.brand,
  barcode: f.barcode ?? null,
  basisUnit: f.basisUnit,
  nutrients: f.nutrients,
  servings: f.servings,
  packageQuantity: f.packageQuantity,
  packageUnit: f.packageUnit,
  /** The person's own version of a catalogue food, which nobody else sees. Any other food is there for every account. */
  version: !!f.copyOf
})
const writtenFood = (w: Out<'foods.write'>) => ({
  food: wholeFood(w.food),
  before: w.before && wholeFood(w.before),
  checks: w.checks,
  alike: w.alike.map(f => ({ id: f.id, name: f.name, brand: f.brand, basisUnit: f.basisUnit, nutrients: f.nutrients })),
  portion: w.portion && { now: w.portion.now, before: w.portion.before, nutrients: w.portion.nutrients },
  volume: w.volume && { density: w.volume.density, before: w.volume.before, nutrients: w.volume.nutrients },
  names: w.names && { before: w.names.before, after: w.names.after, same: sameName(w.names.same) },
  used: w.used.map(u => ({ kind: u.kind, id: u.id, name: u.name, before: u.before, after: u.after })),
  digest: w.digest
})

function day(
  d: Out<'diary.day'>,
  targets: Out<'targets.get'>,
  intakes: Out<'intakes.list'>,
  own: OwnNames,
  scopes: Holds
) {
  return {
    date: d.date,
    meals: d.meals.map(m => ({
      id: m.id,
      name: m.name,
      entries: m.entries.map(e => entry(e, own)),
      subtotal: sum(m.subtotal)
    })),
    drinks: { ml: d.drinks.ml, entries: d.drinks.entries.map(e => ({ ...entry(e, own), ml: e.ml })) },
    supplements: intakes.items.map(i => ({
      name: i.snapshot.name,
      brand: i.snapshot.brand,
      servings: i.servings,
      servingQuantity: i.snapshot.servingQuantity,
      servingUnit: i.snapshot.servingUnit,
      counted: i.countsTowardTotals
    })),
    /** Food and the supplements that count. */
    totals: sum(d.totals.combined),
    targets: targets.current,
    trainingDay: targets.day.training,
    ...(allows(scopes, 'notes', 'view') ? { note: d.note } : {})
  }
}

/** Food and the supplements that count, as a day's totals are. */
function eaten(d: Out<'analytics.history'>['days'][number]) {
  const all: Entry['nutrients'] = { ...d.food }
  for (const [code, v] of Object.entries(d.supplements)) if (v !== undefined) all[code] = (all[code] ?? 0) + v
  return all
}
function history(h: Out<'analytics.history'>) {
  return {
    days: h.days.map(d => ({
      date: d.date,
      logged: d.logged,
      nutrients: eaten(d),
      partial: d.partial,
      waterMl: d.water,
      targets: d.targets
    }))
  }
}

function targets(t: Out<'targets.get'>) {
  return {
    current: t.current,
    base: t.base,
    day: { training: t.day.training, delta: t.day.delta },
    history: t.history.map(h => ({ effectiveFrom: h.effectiveFrom, targets: h.targets }))
  }
}

const checkInRow = (r: Out<'checkIn.decide'>['checkIn']) => ({
  date: r.date,
  tdee: r.tdee,
  status: r.status,
  applied: r.applied,
  previous: r.previous
})
function checkIn(c: Out<'checkIn.get'>, scopes: Holds) {
  const basis = c.estimate.basis
  return {
    ready: c.ready,
    due: c.due,
    paused: c.paused,
    estimate: {
      tdee: c.estimate.tdee,
      confidence: c.estimate.confidence,
      basis: basis && { days: basis.days, completeDays: basis.completeDays, meanIntake: basis.meanIntake }
    },
    current: c.current,
    proposal: c.proposal && {
      energy: c.proposal.energy,
      protein: c.proposal.protein,
      carbohydrate: c.proposal.carbohydrate,
      fat: c.proposal.fat
    },
    missingDays: c.missing?.completeDays ?? 0,
    history: c.history.map(checkInRow),
    ...(allows(scopes, 'bodyweight', 'view')
      ? {
          weight: {
            goalKg: c.goalKg,
            goalReached: c.pace.reached,
            paceKgPerWeek: c.pace.kgPerWeek,
            trendKg: c.trendKg,
            trendChangeKg: basis?.trendChangeKg ?? null,
            weighIns: basis?.weighIns ?? 0,
            missingWeighIns: c.missing?.weighIns ?? 0
          }
        }
      : {}),
    ...(allows(scopes, 'workouts', 'view') && c.training
      ? {
          training: {
            sessions: c.training.sessions,
            verdict: c.training.verdict,
            lifts: c.training.trends.map(l => ({ exerciseId: l.id, name: l.name ?? l.key, changePct: l.pct }))
          }
        }
      : {})
  }
}

/** The weight and the verdict go with body weight, the scale's body fat with measurements: the first
 * two say what the weight did, the last what the scale reads of the body. */
function foodWeight(f: Out<'checkIn.foodWeight'>, scopes: Holds) {
  const weight = allows(scopes, 'bodyweight', 'view')
  const fat = allows(scopes, 'measurements', 'view')
  return {
    ready: f.ready,
    burn: f.burn,
    missingDays: f.missing?.days ?? null,
    weeks: f.weeks.map(w => ({
      from: w.from,
      to: w.to,
      done: w.done,
      fullDays: w.fullDays,
      eaten: w.eaten,
      estimated: w.estimated,
      burn: w.burn,
      counts: w.counts,
      settling: w.settling,
      ...(weight ? { weighIns: w.weighIns, trendKg: w.trendKg, expectedKg: w.expectedKg, changeKg: w.changeKg } : {}),
      ...(fat ? { fatPct: w.fatPct } : {})
    })),
    leftOut: f.days.filter(d => d.kcal !== null && !d.full).map(d => ({ date: d.date, open: d.open })),
    ...(weight
      ? {
          verdict: f.verdict && {
            kind: f.verdict.kind,
            from: f.verdict.from,
            to: f.verdict.to,
            weeks: f.verdict.weeks,
            eaten: f.verdict.eaten,
            burn: f.verdict.burn,
            expectedKg: f.verdict.expectedKg,
            changeKg: f.verdict.changeKg,
            gapKcal: f.verdict.gapKcal
          },
          wait: f.wait && { reason: f.wait.reason, weeks: f.wait.weeks }
        }
      : {}),
    ...(fat ? { fat: f.fat && { direction: f.fat.direction, nowPct: f.fat.nowPct, changePct: f.fat.changePct } } : {}),
    // kg of fat and lean mass are the body fat and the weight together
    ...(weight && fat
      ? {
          mass: f.fat && {
            fatKg: f.fat.fatKg,
            leanKg: f.fat.leanKg,
            fatChangeKg: f.fat.fatChangeKg,
            leanChangeKg: f.fat.leanChangeKg
          }
        }
      : {})
  }
}

function nutrients(r: Out<'analytics.nutrients'>, own: OwnNames) {
  return {
    from: r.from,
    to: r.to,
    days: r.days,
    items: r.items.map(i => ({
      code: i.code,
      unit: i.unit,
      avg: i.avg,
      avgSupplements: i.avgSupp,
      reference: i.reference,
      upperLimit: i.ul,
      limit: i.limit,
      pct: i.pct,
      coverage: i.coverage,
      status: i.status,
      sources: i.sources.map(s => ({ name: s.name, ownName: ownName(own, s.foodId), share: s.share }))
    }))
  }
}

/** A token that holds `nutrition`, with nutrition's operations at hand: a 403 `scope` for one that
 * does not, a 403 for a profile that is not the owner's. */
const read = tokenProcedure.use(({ ctx, next }) => next({ ctx: { food: ctx.ops.tokenFood(ctx.req, ctx.t, 'view') } }))
/** The same at `apply`. Changes go through `ops.tokenFoodWrite`, which counts and logs them. */
const write = tokenProcedure.use(({ ctx, next }) => next({ ctx: { food: ctx.ops.tokenFood(ctx.req, ctx.t, 'apply') } }))

// An entry's own note and what went into a recipe that one time are not among what a token reads, so it
// does not write them either. Its changes don't wait on a device, so they have no age.
const tokenUpdateInput = updateEntryInput.omit({ note: true, estimated: true, recipe: true, agoMs: true })

// Never files the words among the person's own recent searches, which the app shows them.
const tokenSearchInput = searchFoodsInput.pick({ q: true, page: true, pageSize: true, sort: true, mine: true })

export const tokenFoodRouter = router({
  // GET /me
  settings: read.meta({ description: 'The meals of the day.' }).query(async ({ ctx }) => {
    const { settings } = (await ctx.food('me.get')).user
    return {
      mealSlots: (settings.mealSlots ?? []).map(s => ({ id: s.id, name: s.name }))
    }
  }),
  // GET /diary/{date}, /me/targets, /intakes
  day: read
    .meta({
      description: 'One day: its meals with their entries, drinks, supplements, totals and the targets of that day.'
    })
    .input(dayInput)
    .query(async ({ ctx, input }) => {
      const [d, t, i, names] = await Promise.all([
        ctx.food('diary.day', input),
        ctx.food('targets.get', input),
        ctx.food('intakes.list', { from: input.date, to: input.date }),
        ctx.food('foodNames.list')
      ])
      return day(d, t, i, ownNames(names), ctx.t.row.scopes)
    }),
  // GET /analytics/history
  history: read
    .meta({ description: 'Each day of a range: what was eaten, supplements that count included, and its targets.' })
    .input(rangeSchema)
    .query(async ({ ctx, input }) => history(await ctx.food('analytics.history', input))),
  // GET /me/targets
  targets: read
    .meta({ description: 'The targets that hold on a day, the ones set, and every change.' })
    .input(dayInput)
    .query(async ({ ctx, input }) => targets(await ctx.food('targets.get', input))),
  // GET /checkin
  checkIn: read
    .meta({
      description:
        'The estimate of what the person burns, this week’s proposal and the check-ins before. The weight and the lifts behind it only for a token that may see those.'
    })
    .input(dayInput)
    .query(async ({ ctx, input }) => checkIn(await ctx.food('checkIn.get', input), ctx.t.row.scopes)),
  foodWeight: read
    .meta({
      description:
        'What was eaten next to what the weight did, week by week, and whether the two agree. The weight only for a token that may see body weight, the scale’s body fat for one that may see measurements.'
    })
    .input(foodWeightInput)
    .query(async ({ ctx, input }) => foodWeight(await ctx.food('checkIn.foodWeight', input), ctx.t.row.scopes)),
  // GET /analytics/nutrients
  nutrients: read
    .meta({ description: 'Vitamins and minerals over a range: a day’s average against the reference.' })
    .input(rangeSchema)
    .query(async ({ ctx, input }) => {
      const [r, names] = await Promise.all([ctx.food('analytics.nutrients', input), ctx.food('foodNames.list')])
      return nutrients(r, ownNames(names))
    }),
  // GET /foods
  search: read
    .meta({ description: 'Searches the food catalogue on the server, a page at a time. Nothing goes online.' })
    .input(tokenSearchInput)
    .query(async ({ ctx, input }) => {
      const [r, mine, names] = await Promise.all([
        ctx.food('foods.search', { ...input, remember: false }),
        ctx.food('servings.list'),
        ctx.food('foodNames.list')
      ])
      const own = ownNames(names)
      return { items: r.items.map(f => food(f, mine.items, own)), hasMore: r.hasMore, page: r.page }
    }),
  // GET /foods/recent, /saved-meals, /recipes
  library: read
    .meta({ description: 'What the person logs from: recent foods, what is at home, saved meals and recipes.' })
    .query(async ({ ctx }) => {
      const [mine, recent, pantry, saved, recipes, names] = await Promise.all([
        ctx.food('servings.list'),
        ctx.food('foods.recent'),
        ctx.food('pantry.list'),
        ctx.food('savedMeals.list'),
        ctx.food('recipes.list'),
        ctx.food('foodNames.list')
      ])
      const own = ownNames(names)
      return {
        recent: recent.items.map(f => food(f, mine.items, own)),
        pantry: pantry.items.flatMap(i => (i.food && !i.usedUpAt ? [food(i.food, mine.items, own)] : [])),
        savedMeals: saved.items.map(m => ({
          id: m.id,
          name: m.name,
          items: m.items.map(i => part(i, own)),
          totals: sum(m.totals)
        })),
        recipes: recipes.items.map(r => recipe(r, own))
      }
    }),
  // POST /diary/entries, /saved-meals/{id}/log, several at once
  log: write
    .meta({
      description:
        'Logs one or several things into a meal, all or nothing. With dryRun it saves nothing and answers what it would log.'
    })
    .input(logMealInput)
    .mutation(async ({ ctx, input }) => {
      // read first: once something is saved, nothing may fail any more
      const own = ownNames(await ctx.food('foodNames.list'))
      // A dry run is no change, and its answer is nobody's to repeat.
      const { entries, digest } = input.dryRun
        ? await ctx.food('diary.logMeal', { ...input, key: undefined })
        : await ctx.ops.tokenFoodWrite(ctx.req, ctx.t, () => ctx.food('diary.logMeal', input))
      return { entries: entries.map(e => entry(e, own)), digest }
    }),
  // PATCH /diary/entries/{id}
  update: write
    .meta({ description: 'Changes the amount of a diary entry, or moves it to another meal or day.' })
    .input(tokenUpdateInput)
    .mutation(async ({ ctx, input }) => {
      const own = ownNames(await ctx.food('foodNames.list'))
      const { entry: e } = await ctx.ops.tokenFoodWrite(ctx.req, ctx.t, () => ctx.food('diary.update', input))
      return { entry: entry(e, own) }
    }),
  // DELETE /diary/entries/{id}
  remove: write
    .meta({ description: 'Deletes a diary entry, and answers what it was.' })
    .input(entryIdInput)
    .mutation(async ({ ctx, input }) => {
      const own = ownNames(await ctx.food('foodNames.list'))
      const { entry: e } = await ctx.ops.tokenFoodWrite(ctx.req, ctx.t, () => ctx.food('diary.remove', input))
      return { entry: entry(e, own) }
    }),
  recipe: read
    .meta({
      description: 'One recipe with its ingredients, their amounts, and the nutrition of all of it and of a serving.'
    })
    .input(recipeIdInput)
    .query(async ({ ctx, input }) => {
      const [r, mine, names] = await Promise.all([
        ctx.food('recipes.get', input),
        ctx.food('servings.list'),
        ctx.food('foodNames.list')
      ])
      return { recipe: fullRecipe(r.recipe, mine.items, ownNames(names)) }
    }),
  writeRecipe: write
    .meta({
      description:
        'Creates a recipe or changes one. With dryRun it saves nothing and answers what it would save, with the lines that have no food or amount yet; a save needs the digest of that, and every line in place. Days it was logged on keep their values.'
    })
    .input(writeRecipeInput)
    .mutation(async ({ ctx, input }) => {
      const [mine, names] = await Promise.all([ctx.food('servings.list'), ctx.food('foodNames.list')])
      const w = input.dryRun
        ? await ctx.food('recipes.write', { ...input, key: undefined })
        : await ctx.ops.tokenFoodWrite(ctx.req, ctx.t, () => ctx.food('recipes.write', input))
      return written(w, mine.items, ownNames(names))
    }),
  writeFood: write
    .meta({
      description:
        'Adds a food, corrects one, adds a portion or a name of the person’s own, or says what a volume of a food weighs. With dryRun it saves nothing and answers what it would save, with what it changes in recipes and saved meals; a save needs the digest of that. An added food is there for every account on the server. Days that were logged keep their values.'
    })
    .input(writeFoodInput)
    .mutation(async ({ ctx, input }) =>
      writtenFood(
        input.dryRun
          ? await ctx.food('foods.write', { ...input, key: undefined })
          : await ctx.ops.tokenFoodWrite(ctx.req, ctx.t, () => ctx.food('foods.write', input))
      )
    ),
  // POST /foods/describe: a mutation, so a meal is never in an address or a log of them
  match: read
    .meta({ description: 'Reads a meal in words into foods and amounts. Nothing is logged and nothing goes online.' })
    .input(describeInput)
    .mutation(async ({ ctx, input }) => {
      const [r, mine, names] = await Promise.all([
        ctx.food('foods.describe', input),
        ctx.food('servings.list'),
        ctx.food('foodNames.list')
      ])
      const own = ownNames(names)
      return {
        items: r.items.map(l => ({
          line: l.line,
          food: l.food && food(l.food, mine.items, own),
          amount: l.amount,
          unit: l.unit,
          called: l.called ?? null,
          sameName: sameName(l.sameName ?? [])
        }))
      }
    })
})
