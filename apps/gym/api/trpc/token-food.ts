/* What a scoped token reads of the food diary (`tokenFood.*`): the MCP server's food tools. Each
   procedure runs the operation the app's own `food.*` one runs (food/router.ts) and answers the part
   of it a token may have. The token needs the category `nutrition`.

   Some of nutrition's answers carry what other categories cover: the day's note, the weight the
   check-in works from, the lifts beside it. So an answer is built field by field here, never passed
   through: a field added to an operation later stays out until somebody lists it. The person's sex,
   age and height are never in one. */
import { z } from 'zod'
import { allows } from '../tokens.ts'
import type { TokenRow } from '../tokens.ts'
import { router, tokenProcedure } from './init.ts'
import { dayInput, describeInput, rangeSchema, searchFoodsInput } from './food/schemas.ts'
import type { FoodOps } from './food/ops.ts'

type Out<K extends keyof FoodOps> = FoodOps[K]['out']
type Entry = Out<'diary.add'>['entry']
type Food = Out<'foods.get'>['food']
type Holds = TokenRow['scopes']

const entry = (e: Entry) => ({
  id: e.id,
  date: e.date,
  mealSlot: e.mealSlot,
  foodId: e.foodId,
  recipeId: e.recipeId,
  name: e.name,
  brand: e.brand,
  amount: e.amount,
  unit: e.unit,
  /** The food's portions, to say what `serving:<id>` is. */
  servings: e.snapshot.servings ?? [],
  nutrients: e.nutrients,
  flags: e.nutrientFlags
})
const recipe = (r: Out<'recipes.get'>['recipe']) => ({
  id: r.id,
  name: r.name,
  servings: r.servings,
  ingredients: r.ingredients.map(i => ({ name: i.name, amount: i.amount, unit: i.unit })),
  perServing: r.nutrition.perServing,
  flags: r.nutrition.flags
})
const sum = (t: { totals: Entry['nutrients']; flags: Entry['nutrientFlags'] }) => ({
  nutrients: t.totals,
  flags: t.flags
})
const food = (f: Food) => ({
  id: f.id,
  name: f.name,
  brand: f.brand,
  source: f.source,
  category: f.category ?? null,
  basisUnit: f.basisUnit,
  nutrients: f.nutrients,
  servings: f.servings,
  defaultServingId: f.defaultServingId,
  last: f.last ? { amount: f.last.amount, unit: f.last.unit } : null
})

function day(d: Out<'diary.day'>, targets: Out<'targets.get'>, intakes: Out<'intakes.list'>, scopes: Holds) {
  return {
    date: d.date,
    meals: d.meals.map(m => ({ id: m.id, name: m.name, entries: m.entries.map(entry), subtotal: sum(m.subtotal) })),
    drinks: { ml: d.drinks.ml, entries: d.drinks.entries.map(e => ({ ...entry(e), ml: e.ml })) },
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

function history(h: Out<'analytics.history'>) {
  return {
    days: h.days.map(d => ({
      date: d.date,
      logged: d.logged,
      incomplete: d.incomplete,
      nutrients: d.food,
      supplements: d.supplements,
      waterMl: d.water,
      targets: d.targets
    })),
    /** The average of the days with something logged, by ISO week (2026-W41). */
    weeks: h.weeks.map(w => ({
      week: w.period,
      days: w.days,
      loggedDays: w.loggedDays,
      incompleteDays: w.incompleteDays,
      average: w.average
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
    pace: { kgPerWeek: c.pace.kgPerWeek },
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

function nutrients(r: Out<'analytics.nutrients'>) {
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
      sources: i.sources.map(s => ({ name: s.name, share: s.share }))
    }))
  }
}

/** A token that holds `nutrition`, with nutrition's operations at hand: a 403 `scope` for one that
 * does not, a 403 for a profile that is not the owner's. */
const read = tokenProcedure.use(({ ctx, next }) => next({ ctx: { food: ctx.ops.tokenFood(ctx.req, ctx.t, 'view') } }))

// Never files the words among the person's own recent searches, which the app shows them.
const tokenSearchInput = searchFoodsInput.pick({ q: true, page: true, pageSize: true, sort: true, mine: true })

export const tokenFoodRouter = router({
  // GET /diary/{date}, /me/targets, /intakes
  day: read
    .meta({
      description: 'One day: its meals with their entries, drinks, supplements, totals and the targets of that day.'
    })
    .input(dayInput)
    .query(async ({ ctx, input }) => {
      const [d, t, i] = await Promise.all([
        ctx.food('diary.day', input),
        ctx.food('targets.get', input),
        ctx.food('intakes.list', { from: input.date, to: input.date })
      ])
      return day(d, t, i, ctx.t.row.scopes)
    }),
  // GET /analytics/history
  history: read
    .meta({ description: 'Each day of a range with what was eaten and its targets, and the weekly averages.' })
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
  // GET /analytics/nutrients
  nutrients: read
    .meta({ description: 'Vitamins and minerals over a range: a day’s average against the reference.' })
    .input(rangeSchema)
    .query(async ({ ctx, input }) => nutrients(await ctx.food('analytics.nutrients', input))),
  // GET /foods
  search: read
    .meta({ description: 'Searches the food catalogue on the server, a page at a time. Nothing goes online.' })
    .input(tokenSearchInput)
    .query(async ({ ctx, input }) => {
      const r = await ctx.food('foods.search', { ...input, remember: false })
      return { items: r.items.map(food), hasMore: r.hasMore, page: r.page }
    }),
  // GET /foods/recent, /saved-meals, /recipes, /me
  library: read
    .meta({ description: 'What the person logs from: the meals of their day, recent foods, saved meals and recipes.' })
    .query(async ({ ctx }) => {
      const [me, recent, saved, recipes] = await Promise.all([
        ctx.food('me.get'),
        ctx.food('foods.recent'),
        ctx.food('savedMeals.list'),
        ctx.food('recipes.list')
      ])
      return {
        mealSlots: (me.user.settings.mealSlots ?? []).map(s => ({ id: s.id, name: s.name })),
        recent: recent.items.map(food),
        savedMeals: saved.items.map(m => ({
          id: m.id,
          name: m.name,
          items: m.items.map(i => ({ name: i.name, amount: i.amount, unit: i.unit })),
          totals: sum(m.totals)
        })),
        recipes: recipes.items.map(recipe)
      }
    }),
  // POST /foods/describe: a mutation, so a meal is never in an address or a log of them
  match: read
    .meta({ description: 'Reads a meal in words into foods and amounts. Nothing is logged and nothing goes online.' })
    .input(describeInput)
    .mutation(async ({ ctx, input }) => ({
      items: (await ctx.food('foods.describe', input)).items.map(l => ({
        line: l.line,
        food: l.food && food(l.food),
        amount: l.amount,
        unit: l.unit
      }))
    }))
})
