/* The food tools that read (food-write-tools.ts logs): the diary, its history against the targets, the weekly check-in, vitamins and
   minerals, and what there is to log. They read through the api's `tokenFood` procedures
   (src/services/api/trpc/token-food.ts), which give a token the food it may see and leave out what belongs to
   other categories. Food is not in the profile the other tools read.

   No nutrition is worked out here: the numbers are the server's, as the app shows them. This file
   names them with their units, rounds them, and drops what an assistant has no use for. A value the
   food's data does not state is left out, and a total some foods did not state is listed under
   `incomplete`; neither ever becomes a 0. */
import { z } from 'zod'
import { defineTool } from './tool.ts'
import { isoDate } from './tools.ts'
import { McpError, apiConfig, foodCall, type FoodAnswers } from './api-client.ts'
import { addDays, daysBetween, startOfWeek, today } from '@forklift/core/time'

type Day = FoodAnswers['day']
export type Entry = Day['meals'][number]['entries'][number]
type Food = FoodAnswers['search']['items'][number]
type Nutrients = Entry['nutrients']
type HistoryRow = FoodAnswers['history']['days'][number]
type Flags = Entry['flags']

const WEEKS_AFTER_DAYS = 62
const RANGE_MAX_DAYS = 731

/* ---------- numbers ---------- */

// What the diary's tools name of a food, with the unit in the name. The rest is get_nutrients'.
export const MACROS: Record<string, string> = {
  energy: 'energy_kcal',
  protein: 'protein_g',
  carbohydrate: 'carbs_g',
  fat: 'fat_g',
  fibre: 'fibre_g'
}
export const DAY_FIELDS: Record<string, string> = {
  ...MACROS,
  sugars: 'sugars_g',
  saturated_fat: 'saturated_fat_g',
  sodium: 'sodium_mg',
  alcohol: 'alcohol_g',
  caffeine: 'caffeine_mg'
}
const TARGET_FIELDS: Record<string, string> = {
  ...MACROS,
  sugars: 'sugars_g_max',
  sodium: 'sodium_mg_max',
  water: 'water_ml'
}

const round = (v: number) => (Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 10) / 10)
export function named(n: Partial<Record<string, number>> | null | undefined, fields: Record<string, string>) {
  const out: Record<string, number> = {}
  for (const [code, name] of Object.entries(fields)) {
    const v = n?.[code]
    if (typeof v === 'number') out[name] = round(v)
  }
  return out
}
/** The values of a sum, and the ones that are a lower bound because some foods do not state them. */
export function total(s: { nutrients: Nutrients; flags: Flags }, fields: Record<string, string>) {
  const incomplete = Object.keys(fields)
    .filter(c => s.flags[c] === 'partial')
    .map(c => fields[c])
  return { ...named(s.nutrients, fields), ...(incomplete.length ? { incomplete } : {}) }
}
export const targetsView = (t: Day['targets']) => (t ? named(t, TARGET_FIELDS) : null)

/* ---------- foods and entries ---------- */

/** "200 g", "2 × 1 slice (30 g)": an amount as a person says it. */
export function portion(amount: number, unit: string, servings: Entry['servings']): string {
  const s = servings.find(x => unit === `serving:${x.id}`)
  if (!s) return `${amount} ${unit.startsWith('serving') ? 'serving' : unit}`
  const size = s.unit === 'serving' || s.label.includes(`${s.quantity} ${s.unit}`) ? '' : ` (${s.quantity} ${s.unit})`
  return amount === 1 ? s.label + size : `${amount} × ${s.label}${size}`
}
/**
 * What the user calls it, which is the name they see in the app; `name` beside it is the food's real one. `called`:
 * the name of theirs it was found by, said when that is another one.
 */
export const ownNameView = (f: { ownName: string | null }, called: string | null = null) => {
  const shown = f.ownName ?? called
  return {
    ...(shown ? { users_own_name: shown } : {}),
    ...(called && called !== shown ? { found_by_own_name: called } : {})
  }
}
/** The same in one line: "Nutella cookies (biscuits)". */
const bothNames = (f: { name: string; ownName: string | null }) => (f.ownName ? `${f.ownName} (${f.name})` : f.name)
export const entryView = (e: Entry) => ({
  entry_id: e.id,
  name: e.name,
  ...ownNameView(e),
  ...(e.brand ? { brand: e.brand } : {}),
  portion: portion(e.amount, e.unit, e.servings),
  ...named(e.nutrients, MACROS),
  // The amount or the numbers are a guess.
  ...(e.estimated ? { estimated: true } : {})
})
/** The portions a food can be counted in, each as the `unit` to give. */
export const portionsView = (servings: Entry['servings']) =>
  servings.length
    ? { portions: servings.map(s => ({ unit: `serving:${s.id}`, is: portion(1, `serving:${s.id}`, servings) })) }
    : {}
const PER = { g: '100 g', ml: '100 ml', serving: '1 serving' }
const foodView = (f: Food) => ({
  food_id: f.id,
  name: f.name,
  ...(f.brand ? { brand: f.brand } : {}),
  ...ownNameView(f, f.called),
  per: PER[f.basisUnit],
  ...named(f.nutrients, MACROS),
  ...portionsView(f.servings),
  ...(f.last ? { last_logged: portion(f.last.amount, f.last.unit, f.servings) } : {})
})

/* ---------- dates ---------- */

const fail = (message: string) => new McpError('EINVAL', message)
/** The meals of the day, and today in the profile's zone (state.ts). */
export async function settings() {
  const { mealSlots } = await call('settings')
  return { now: today(), mealSlots }
}
/** The days asked for, `days` back to today when left out. It ends today at the latest: what the
 *  diary holds after that is planned, not eaten. */
function rangeOf(p: { from?: string | undefined; to?: string | undefined }, days: number, now: string) {
  const to = p.to && p.to < now ? p.to : now
  if (p.from && p.from > now) throw fail(`${p.from} is still to come: get_food_day shows what is planned for a day`)
  const from = p.from ?? addDays(to, 1 - days)
  if (from > to) throw fail(`from (${from}) is after to (${to})`)
  if (daysBetween(from, to) > RANGE_MAX_DAYS) throw fail('the range can be two years at most')
  return { from, to }
}
export const call = <K extends keyof FoodAnswers>(name: K, input?: Parameters<typeof foodCall<K>>[2]) =>
  foodCall(apiConfig(), name, input)

const dateArg = (what: string) => isoDate().optional().describe(`${what}, YYYY-MM-DD. Today when left out.`)
const rangeArgs = (days: number) => ({
  from: isoDate().optional().describe(`The first day, YYYY-MM-DD. ${days} days up to \`to\` when left out.`),
  to: isoDate().optional().describe('The last day, included, YYYY-MM-DD. Today when left out or later than today.')
})

/* ---------- the tools ---------- */

export const getFoodDay = defineTool({
  name: 'get_food_day',
  description:
    "Show one day of the user's food diary: each meal with its entries (what, how much, energy and macros), drinks, supplements taken, the day's totals and the targets that hold on that day. A day in the future holds what the user planned, and today is still in progress. `incomplete` lists totals that are a lower bound, because some foods do not state that value. Entries carry an `entry_id`. `users_own_name` is what the user calls that food and sees in the app: use it when you talk to them, `name` is its real one.",
  schema: { date: dateArg('The day') },
  handler: async ({ date }) => {
    const now = today()
    const d = await call('day', { date: date ?? now })
    const drinks = d.drinks.entries
    return {
      date: d.date,
      ...(d.date === now ? { in_progress: true } : {}),
      ...(d.date > now ? { planned: true } : {}),
      meals: d.meals.map(m => ({
        meal_id: m.id,
        name: m.name,
        entries: m.entries.map(entryView),
        ...(m.entries.length ? { subtotal: total(m.subtotal, MACROS) } : {})
      })),
      ...(drinks.length ? { drinks: drinks.map(e => ({ ...entryView(e), ml: e.ml })) } : {}),
      // Drinks, and what was drunk with a meal.
      water_ml: d.drinks.ml,
      ...(d.supplements.length
        ? {
            supplements: d.supplements.map(s => ({
              name: s.name,
              ...(s.brand ? { brand: s.brand } : {}),
              taken: `${s.servings} × ${s.servingQuantity} ${s.servingUnit}`,
              in_totals: s.counted
            }))
          }
        : {}),
      totals: total(d.totals, DAY_FIELDS),
      targets: targetsView(d.targets),
      ...(d.trainingDay === null ? {} : { training_day: d.trainingDay }),
      ...(d.note ? { note: d.note } : {})
    }
  }
})

const incompleteOf = (codes: readonly string[], fields: Record<string, string>) => {
  const names = Object.keys(fields)
    .filter(c => codes.includes(c))
    .map(c => fields[c])
  return names.length ? { incomplete: names } : {}
}
/** A week's logged days on average. A value some days do not have is the average of those that do,
 *  and one that is a lower bound on some day is one here. */
export function weeksOf(days: readonly HistoryRow[]) {
  const weeks = new Map<string, HistoryRow[]>()
  for (const d of days) {
    const week = startOfWeek(d.date)
    weeks.set(week, [...(weeks.get(week) ?? []), d])
  }
  return [...weeks].map(([week, list]) => {
    const average: Nutrients = {}
    for (const code of Object.keys(DAY_FIELDS)) {
      const values = list.map(d => d.nutrients[code]).filter(v => v !== undefined)
      if (values.length) average[code] = values.reduce((a, b) => a + b, 0) / values.length
    }
    return {
      week_of: week,
      logged_days: list.length,
      average: named(average, DAY_FIELDS),
      ...incompleteOf(
        list.flatMap(d => d.partial),
        DAY_FIELDS
      )
    }
  })
}

export const getFoodHistory = defineTool({
  name: 'get_food_history',
  description: `Show what the user ate over a range of days: each logged day's energy, macros (counted supplements included) and water next to that day's targets, and an average per week from its Monday, without today, which is still in progress. Use it for questions about trends and consistency, or to set food beside training from list_workouts. Days with nothing logged are only counted: they are unknown, not fasting. Averages are over the logged days, and "incomplete" lists values that are a lower bound. A range longer than ${WEEKS_AFTER_DAYS} days comes as weeks only unless \`by\` is "day".`,
  schema: {
    ...rangeArgs(14),
    by: z
      .enum(['day', 'week'])
      .optional()
      .describe('"day" for a row per logged day, "week" for the weekly averages only.')
  },
  handler: async ({ by, ...range }) => {
    const now = today()
    const { from, to } = rangeOf(range, 14, now)
    const h = await call('history', { from, to })
    const logged = h.days.filter(d => d.logged)
    const perDay = by ? by === 'day' : h.days.length <= WEEKS_AFTER_DAYS
    return {
      from,
      to,
      days: h.days.length,
      logged_days: logged.length,
      ...(perDay
        ? {
            by_day: logged.map(d => ({
              date: d.date,
              ...(d.date === now ? { in_progress: true } : {}),
              ...named(d.nutrients, MACROS),
              ...incompleteOf(d.partial, MACROS),
              water_ml: d.waterMl,
              targets: named(d.targets, MACROS)
            }))
          }
        : {}),
      by_week: weeksOf(logged.filter(d => d.date !== now))
    }
  }
})

export const getNutritionTargets = defineTool({
  name: 'get_nutrition_targets',
  description:
    "Show the user's daily nutrition targets: the ones that hold on a day (training and rest days can differ), the ones they set, and each change over time. `null` means none are set. Read only: the user changes targets in the app.",
  schema: { date: dateArg('The day to read the targets for') },
  handler: async ({ date }) => {
    const on = date ?? today()
    const r = await call('targets', { date: on })
    return {
      date: on,
      targets: targetsView(r.current),
      ...(r.day.training === null ? {} : { training_day: r.day.training, training_change_kcal: r.day.delta }),
      base_targets: targetsView(r.base),
      changes: r.history.map(h => ({ from: h.effectiveFrom, targets: targetsView(h.targets) }))
    }
  }
})

export const getFoodCheckIn = defineTool({
  name: 'get_food_check_in',
  description:
    "Show the app's weekly nutrition check-in: its estimate of how much energy the user burns a day, how sure it is (`confidence`, 0 to 1), the targets it proposes this week and the check-ins before. The weight goal, pace and trend and the lifts it compares come only when the user lets you see body weight and workouts. Read only: the user accepts or skips the proposal in the app.",
  schema: {},
  handler: async () => {
    const c = await call('checkIn', { date: today() })
    const macros = (m: Partial<Record<string, number>> | null) => (m ? named(m, MACROS) : null)
    return {
      state: c.paused ? 'paused' : !c.ready ? 'needs more data' : c.due ? 'due' : 'up to date',
      ...(c.ready ? {} : { complete_days_missing: c.missingDays }),
      estimated_burn_kcal: round(c.estimate.tdee),
      confidence: Math.round(c.estimate.confidence * 100) / 100,
      ...(c.estimate.basis
        ? {
            based_on: {
              days: c.estimate.basis.days,
              complete_days: c.estimate.basis.completeDays,
              ...(c.estimate.basis.meanIntake === null ? {} : { mean_intake_kcal: round(c.estimate.basis.meanIntake) })
            }
          }
        : {}),
      current_targets: macros(c.current),
      proposed_targets: macros(c.proposal),
      ...(c.weight
        ? {
            weight: {
              goal_kg: c.weight.goalKg,
              goal_reached: c.weight.goalReached,
              planned_pace_kg_per_week: Math.round(c.weight.paceKgPerWeek * 100) / 100,
              trend_kg: c.weight.trendKg === null ? null : round(c.weight.trendKg),
              trend_change_kg: c.weight.trendChangeKg === null ? null : Math.round(c.weight.trendChangeKg * 100) / 100,
              weigh_ins: c.weight.weighIns,
              ...(c.weight.missingWeighIns ? { weigh_ins_missing: c.weight.missingWeighIns } : {})
            }
          }
        : {}),
      ...(c.training
        ? {
            training: {
              sessions: c.training.sessions,
              strength: c.training.verdict,
              lifts: c.training.lifts.map(l => ({
                exercise_id: l.exerciseId,
                ...(l.name ? { name: l.name } : {}),
                change_pct: round(l.changePct)
              }))
            }
          }
        : {}),
      past_check_ins: c.history.map(r => ({
        date: r.date,
        decision: r.status,
        estimated_burn_kcal: round(r.tdee),
        targets_before: macros(r.previous),
        targets_after: macros(r.applied)
      }))
    }
  }
})

export const getFoodAndWeight = defineTool({
  name: 'get_food_and_weight',
  description:
    'Show whether the food the user logs explains what their scale does, week by week (Monday to Sunday): the average energy of the fully logged days, what they burn, the change of weight that should give and the change of the trend weight, and over the last four finished weeks whether the two agree. `gap_kcal_a_day` above 0 means the scale says more was eaten, or less burned, than the log does. Weeks with `compared: false` had too little logged, are still running, or came right after eating changed a lot, when water moves first. Weight comes only when the user lets you see body weight, the body fat of their scale only with measurements; a scale reads body fat roughly, so speak of its direction, not of one value. Read only.',
  schema: {
    weeks: z
      .number()
      .int()
      .min(1)
      .max(104)
      .optional()
      .describe('How many weeks back, this one included. 12 when left out.')
  },
  handler: async ({ weeks = 12 }) => {
    const now = today()
    const f = await call('foodWeight', { date: now, from: addDays(startOfWeek(now), -7 * (weeks - 1)) })
    const some = (o: Record<string, number | null | undefined>) =>
      Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'number'))
    return {
      burn_known: f.ready,
      ...(f.ready ? { burn_kcal_a_day: round(f.burn) } : {}),
      ...(f.missingDays === null ? {} : { days_of_logging_and_weighing_in_to_go: f.missingDays }),
      ...(f.verdict
        ? {
            verdict: {
              food_and_scale: { agree: 'agree', roughly: 'roughly agree', apart: 'do not agree' }[f.verdict.kind],
              from: f.verdict.from,
              to: f.verdict.to,
              weeks_compared: f.verdict.weeks,
              eaten_kcal_a_day: f.verdict.eaten,
              burn_kcal_a_day: f.verdict.burn,
              expected_change_kg_a_week: f.verdict.expectedKg,
              change_kg_a_week: f.verdict.changeKg,
              gap_kcal_a_day: f.verdict.gapKcal
            }
          }
        : f.wait
          ? {
              no_verdict_yet: {
                because: {
                  early: 'the burn was not known well enough before the last four weeks',
                  gaps: 'too many of the last four weeks lack full days or weigh-ins',
                  settling: 'eating changed a lot, and water moves first'
                }[f.wait.reason],
                ...(f.wait.weeks === null ? {} : { about_weeks_to_go: f.wait.weeks })
              }
            }
          : {}),
      ...(f.fat
        ? {
            scale_body_fat: {
              direction: f.fat.direction,
              trend_pct: f.fat.nowPct,
              change_points_28_days: f.fat.changePct,
              ...some({
                about_fat_kg: f.mass?.fatKg,
                about_lean_kg: f.mass?.leanKg,
                fat_change_kg_28_days: f.mass?.fatChangeKg,
                lean_change_kg_28_days: f.mass?.leanChangeKg
              })
            }
          }
        : {}),
      weeks: f.weeks.map(w => ({
        from: w.from,
        to: w.to,
        ...(w.done ? {} : { in_progress: true }),
        compared: w.done && w.counts && !w.settling && w.burn !== null,
        full_days: w.fullDays,
        ...some({
          weigh_ins: w.weighIns,
          eaten_kcal_a_day: w.eaten,
          burn_kcal_a_day: w.burn,
          expected_change_kg: w.expectedKg,
          change_kg: w.changeKg,
          trend_kg: w.trendKg,
          scale_body_fat_pct: w.fatPct
        }),
        ...(w.estimated ? { guessed_pct: Math.round(w.estimated * 100) } : {})
      })),
      days_left_out: f.leftOut.map(d => ({ date: d.date, ...(d.open.length ? { nothing_logged_in: d.open } : {}) }))
    }
  }
})

export const getNutrients = defineTool({
  name: 'get_nutrients',
  description:
    'Show vitamins, minerals and similar nutrients over a range: the average of the logged days (food and supplements) against the reference for the user, and the foods most of it came from. `coverage_pct` is how much of the energy eaten came from foods that state the nutrient: with a low one the average is too low to judge, so say so instead of calling it a deficiency. `not_stated` lists nutrients none of the foods state: nothing is known about those. `at_most` marks a ceiling, not a goal.',
  schema: rangeArgs(14),
  handler: async range => {
    const { from, to } = rangeOf(range, 14, today())
    const r = await call('nutrients', { from, to })
    // No food states it and no supplement has it: the server's 0 is nobody's intake. Coverage alone
    // does not tell: it is a share of the energy, so caffeine from black coffee rounds to 0.
    const unstated = (i: (typeof r.items)[number]) => !i.coverage && !i.avg && !i.sources.length
    return {
      from,
      to,
      logged_days: r.days,
      not_stated: r.items.filter(unstated).map(i => i.code),
      nutrients: r.items
        .filter(i => !unstated(i))
        .map(i => ({
          nutrient: i.code,
          unit: i.unit,
          average: round(i.avg),
          ...(i.avgSupplements ? { from_supplements: round(i.avgSupplements) } : {}),
          reference: round(i.reference),
          pct_of_reference: Math.round(i.pct),
          ...(i.limit ? { at_most: true } : {}),
          ...(i.upperLimit === null ? {} : { upper_limit: i.upperLimit }),
          status: i.status,
          coverage_pct: Math.round(i.coverage * 100),
          top_sources: i.sources.slice(0, 3).map(s => `${bothNames(s)} (${Math.round(s.share * 100)}%)`)
        }))
    }
  }
})

const LIBRARY_MAX = 30
export const searchFoods = defineTool({
  name: 'search_foods',
  description:
    "Find foods to talk about or log: the food catalogue on the user's server, their own foods, saved meals and recipes, with ids, energy and macros, and the portions each food can be counted in. `users_own_name` is what the user calls a food and sees in the app, `found_by_own_name` another name of theirs that the words matched. Without `query` it answers the foods the user logged lately or put in a recipe (`last_logged` only on the logged ones) and everything they saved, and `in_pantry`: what they have at home, which says nothing about being eaten. Searches the user's server only, never the internet. For a meal described in words use match_meal, for a recipe's amounts get_recipe.",
  schema: {
    query: z.string().trim().min(1).max(120).optional().describe('The words to look for, such as "greek yogurt".'),
    mine: z.boolean().optional().describe('Only foods the user added themselves.'),
    sort: z.enum(['relevance', 'protein']).optional().describe('"protein" for the most protein per kcal first.'),
    limit: z.number().int().min(1).max(50).optional().describe('How many catalogue foods at most. 10 when left out.'),
    page: z.number().int().min(1).max(100).optional().describe('The next ones, when `more` was true: 2, 3, ...')
  },
  handler: async ({ query, mine, sort, limit, page }) => {
    const searching = !!(query || mine || sort)
    const [{ mealSlots }, library, found] = await Promise.all([
      settings(),
      call('library'),
      searching
        ? call('search', {
            q: query ?? '',
            mine: !!mine,
            sort: sort ?? 'relevance',
            page: page ?? 1,
            pageSize: limit ?? 10
          })
        : null
    ])
    const words = (query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    const hit = (x: { name: string }) => words.every(w => x.name.toLowerCase().includes(w))
    const meals = library.savedMeals.filter(hit).slice(0, LIBRARY_MAX)
    const recipes = library.recipes.filter(hit).slice(0, LIBRARY_MAX)
    return {
      ...(found
        ? { foods: found.items.map(foodView), more: found.hasMore }
        : {
            // the logged ones first: a long recipe's ingredients are no reason to leave out what is eaten
            recent_foods: [...library.recent.filter(f => f.last), ...library.recent.filter(f => !f.last)]
              .slice(0, limit ?? 20)
              .map(foodView),
            in_pantry: library.pantry.slice(0, limit ?? 100).map(foodView)
          }),
      saved_meals: meals.map(m => ({
        saved_meal_id: m.id,
        name: m.name,
        foods: m.items.map(bothNames),
        ...total(m.totals, MACROS)
      })),
      recipes: recipes.map(r => ({
        recipe_id: r.id,
        name: r.name,
        makes_servings: r.servings,
        ingredients: r.ingredients.map(bothNames),
        per_serving: total({ nutrients: r.perServing, flags: r.flags }, MACROS)
      })),
      meals_of_the_day: mealSlots.map(s => ({ meal_id: s.id, name: s.name }))
    }
  }
})

/** Another food the user calls the same. */
export const sameNameView = (f: { id: string; name: string; brand: string | null; called: string }) => ({
  food_id: f.id,
  name: f.brand ? `${f.name} (${f.brand})` : f.name,
  called: f.called
})
/** That a line was matched by a name of the user's own, and what else it may have meant. */
export const foundBy = (l: {
  food: { ownName: string | null } | null
  called: string | null
  sameName: Parameters<typeof sameNameView>[0][]
}) =>
  l.called === null
    ? {}
    : {
        ...ownNameView(l.food ?? { ownName: null }, l.called),
        ...(l.sameName.length ? { also_called_so: l.sameName.map(sameNameView) } : {})
      }

export const matchMeal = defineTool({
  name: 'match_meal',
  description:
    'Read a meal in words ("2 eggs, a banana and 200 g skyr") into foods of the user\'s catalogue with their amounts. Logs nothing. Each line is the best match of a plain text search, so check it against what the user said. A name of the user\'s own for a food goes first: `users_own_name` is the one they see in the app, `found_by_own_name` another of theirs that the line said. `also_called_so` lists other foods they call the same: ask which one they mean. `food` is null when nothing fits, and `amount` is null when the line gave none or the food cannot be counted that way.',
  schema: {
    text: z.string().trim().min(2).max(1000).describe('What was eaten, foods separated by commas, "and" or new lines.')
  },
  handler: async ({ text }) => ({
    items: (await call('match', { text })).items.map(l => ({
      text: l.line,
      food: l.food && foodView(l.food),
      ...foundBy(l),
      amount: l.amount,
      ...(l.amount === null ? {} : { unit: l.unit, portion: portion(l.amount, l.unit, l.food?.servings ?? []) })
    }))
  })
})

export const FOOD_TOOLS = [
  getFoodDay,
  getFoodHistory,
  getNutritionTargets,
  getFoodCheckIn,
  getFoodAndWeight,
  getNutrients,
  searchFoods,
  matchMeal
]
