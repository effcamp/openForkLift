/* The tools that change the food diary: log_food, update_food_entry and delete_food_entry.

   log_food saves only what was previewed. A first call answers what would be logged, with a
   `save_key`; the same call with that key saves it. The key is `<random>.<day>.<mark>.<digest>`: the
   day the preview was for, a mark of what was asked, and the server's digest of what it would log.
   So a save that asks for something else is refused, and so is one whose food or recipe was edited
   since. The whole key is the write's retry key on the server: a save sent twice (its answer lost on
   the way) logs once. Two coffees are still two coffees: each has its own preview. */
import crypto from 'node:crypto'
import { z } from 'zod'
import { defineTool } from './tool.ts'
import { isoDate } from './tools.ts'
import { isDay } from '../../frontend/src/lib/time.ts'
import { McpError } from './api-client.ts'
import { DAY_FIELDS, MACROS, call, entryView, settings, targetsView, total, type Entry } from './food-tools.ts'

const fail = (message: string) => new McpError('EINVAL', message)
/** Where drinks go: beside the meals of the settings, always there. */
const DRINKS = { id: 'drinks', name: 'Drinks' }

const mealArg = () =>
  z
    .string()
    .trim()
    .min(1)
    .max(60)
    .describe('The meal, by id or name as search_foods and get_food_day list them, or "drinks".')
/** The meal somebody named, or an error that says which there are. */
function mealOf(asked: string, slots: readonly { id: string; name: string }[]) {
  const all = [...slots, DRINKS]
  const want = asked.toLowerCase()
  const hit =
    all.find(s => s.id === asked) ?? all.find(s => s.name.toLowerCase() === want || s.id.toLowerCase() === want)
  if (!hit) throw fail(`there is no meal "${asked}": the user's are ${all.map(s => `${s.name} (${s.id})`).join(', ')}`)
  return hit
}

const value = (what: string) => z.number().min(0).max(100000).optional().describe(`${what} of the whole portion.`)
const itemSchema = z.object({
  food_id: z
    .uuid()
    .optional()
    .describe('A food, by its id from search_foods or match_meal. Give `amount` and `unit` too.'),
  recipe_id: z.uuid().optional().describe("One of the user's recipes; `amount` counts its servings (1 when left out)."),
  saved_meal_id: z.uuid().optional().describe('A saved meal, logged whole with its own amounts.'),
  quick_entry: z
    .object({
      name: z.string().trim().min(1).max(200).describe('What it was, as the diary shows it.'),
      energy_kcal: value('The energy in kcal'),
      protein_g: value('The protein in g'),
      carbs_g: value('The carbohydrate in g'),
      fat_g: value('The fat in g'),
      fibre_g: value('The fibre in g')
    })
    .optional()
    .describe(
      'Something no food fits: a name and what is known of it. Leave out what you do not know, never put 0 for it.'
    ),
  amount: z.number().positive().max(100000).optional().describe('How much, counted in `unit`.'),
  unit: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe('What `amount` counts: g, ml, oz, "serving", or a portion of that food as "serving:<id>".'),
  estimated: z
    .boolean()
    .optional()
    .describe(
      'True when the amount or the numbers are a guess. A quick entry is one unless you say false, for numbers the user gave.'
    )
})
type Item = z.infer<typeof itemSchema>

/** An item as the api takes it, with a refusal that names it. */
function itemFor(i: Item, n: number) {
  const kinds = [i.food_id, i.recipe_id, i.saved_meal_id, i.quick_entry].filter(Boolean).length
  if (kinds !== 1) throw fail(`item ${n + 1}: give one of food_id, recipe_id, saved_meal_id or quick_entry`)
  if (i.food_id && (i.amount === undefined || !i.unit)) throw fail(`item ${n + 1}: a food needs amount and unit`)
  if ((i.saved_meal_id || i.quick_entry) && (i.amount !== undefined || i.unit))
    throw fail(`item ${n + 1}: a saved meal and a quick entry are logged whole, without amount and unit`)
  const q = i.quick_entry
  if (q) {
    const nutrients: Record<string, number> = {}
    for (const [code, name] of Object.entries(MACROS)) {
      const v = q[name as Exclude<keyof typeof q, 'name'>]
      if (v !== undefined) nutrients[code] = v
    }
    if (!Object.keys(nutrients).length) throw fail(`item ${n + 1}: a quick entry needs at least one number`)
    return { custom: { name: q.name, nutrients }, estimated: i.estimated ?? true }
  }
  if (i.saved_meal_id) {
    if (i.estimated !== undefined) throw fail(`item ${n + 1}: a saved meal keeps its own entries, without estimated`)
    return { savedMealId: i.saved_meal_id }
  }
  return {
    ...(i.food_id ? { foodId: i.food_id } : { recipeId: i.recipe_id }),
    amount: i.amount ?? 1,
    unit: i.unit ?? 'serving',
    estimated: i.estimated ?? false
  }
}

/** What the items come to together, and what is a lower bound in it. */
function sumOf(entries: readonly Entry[]) {
  const nutrients: Entry['nutrients'] = {}
  const flags: Entry['flags'] = {}
  for (const code of Object.keys(MACROS)) {
    for (const e of entries) {
      const v = e.nutrients[code]
      if (v !== undefined) nutrients[code] = (nutrients[code] ?? 0) + v
      if (v === undefined || e.flags[code] === 'partial') flags[code] = 'partial'
    }
  }
  return total({ nutrients, flags }, MACROS)
}

/** The day after a change, for the assistant to say where it leaves the user. The change is saved by
 *  then, so a day that cannot be read is left out instead of failing it. */
async function dayNow(date: string) {
  try {
    const d = await call('day', { date })
    return { day_totals: total(d.totals, DAY_FIELDS), day_targets: targetsView(d.targets) }
  } catch {
    return {}
  }
}

const markOf = (what: unknown) =>
  crypto.createHash('sha256').update(JSON.stringify(what)).digest('base64url').slice(0, 16)

export const logFood = defineTool({
  name: 'log_food',
  description:
    'Log what the user ate or drank to one meal of their food diary, all of it or nothing. Always two calls: without `save_key` it saves nothing and answers a preview with the matched foods, amounts, energy and macros; show that to the user, and once they agree send the same call again with the `save_key` it gave. Find foods with match_meal or search_foods first and use their ids; take quick_entry only when no food fits. Ask when you do not know how much, or mark the item `estimated`. A day in the future is logged as planned.',
  schema: {
    date: isoDate().optional().describe('The day it was eaten, YYYY-MM-DD. Today when left out.'),
    meal: mealArg(),
    items: z.array(itemSchema).min(1).max(30).describe('What was eaten.'),
    save_key: z
      .string()
      .min(1)
      .max(100)
      .optional()
      .describe('The key from the preview the user agreed to, with everything else as it was. Never make one up.')
  },
  handler: async ({ date, meal, items, save_key }) => {
    const { now, mealSlots } = await settings()
    const [, previewed, asked, digest] = save_key?.split('.') ?? []
    // A save is for the day its preview was, also when midnight has passed since.
    const on = date ?? (previewed && isDay(previewed) ? previewed : now)
    const slot = mealOf(meal, mealSlots)
    const what = { date: on, mealSlot: slot.id, items: items.map(itemFor) }
    const mark = markOf(what)
    if (save_key && (asked !== mark || !digest))
      throw fail(
        'this is not what that preview showed, so this call saved nothing: call log_food without save_key for a new preview'
      )
    const r = await call('log', save_key ? { ...what, key: save_key, digest } : { ...what, dryRun: true }).catch(
      (e: unknown) => {
        if (e instanceof McpError && e.status === 409 && /has changed since/.test(e.message))
          throw fail(`${e.message} the preview, so nothing was saved: call log_food without save_key for a new one`)
        throw e
      }
    )
    const { entries } = r
    const shown = {
      date: on,
      ...(on > now ? { planned: true } : {}),
      meal: slot.name,
      // A preview's entries are not in the diary, so they have no id to change them by.
      entries: entries.map(entryView).map(({ entry_id, ...e }) => (save_key ? { entry_id, ...e } : e)),
      total: sumOf(entries)
    }
    if (save_key) return { saved: true, ...shown, ...(await dayNow(on)) }
    return {
      saved: false,
      ...shown,
      save_key: [crypto.randomBytes(9).toString('base64url'), on, mark, r.digest].join('.'),
      next: 'Show this to the user. When they agree, send the same call with this save_key.'
    }
  }
})

export const updateFoodEntry = defineTool({
  name: 'update_food_entry',
  description:
    'Change one entry of the food diary: its amount, or the meal or day it is in. Take `entry_id` from get_food_day. To change what the food is, delete the entry and log the right one. Only for a change the user asked for.',
  schema: {
    entry_id: z.uuid().describe('The entry, by its id from get_food_day or log_food.'),
    amount: z.number().positive().max(100000).optional().describe('The new amount, counted in `unit`.'),
    unit: z
      .string()
      .min(1)
      .max(64)
      .optional()
      .describe('What the amount counts: g, ml, "serving" or "serving:<id>". The entry\'s own when left out.'),
    meal: mealArg().optional(),
    date: isoDate().optional().describe('The day to move it to, YYYY-MM-DD.')
  },
  handler: async ({ entry_id, amount, unit, meal, date }) => {
    // The server would count the old amount in the new unit: 200 g to 200 servings.
    if (unit && amount === undefined) throw fail('give the amount with the unit')
    if (amount === undefined && !meal && !date) throw fail('nothing to change: give an amount, a meal or a date')
    const slot = meal ? mealOf(meal, (await settings()).mealSlots) : null
    const { entry } = await call('update', {
      id: entry_id,
      ...(amount === undefined ? {} : { amount }),
      ...(unit ? { unit } : {}),
      ...(slot ? { mealSlot: slot.id } : {}),
      ...(date ? { date } : {})
    })
    return {
      saved: true,
      date: entry.date,
      meal_id: entry.mealSlot,
      entry: entryView(entry),
      ...(await dayNow(entry.date))
    }
  }
})

export const deleteFoodEntry = defineTool({
  name: 'delete_food_entry',
  description:
    'Delete one entry from the food diary. Only after the user said yes to deleting that entry: pass confirm: true. It answers what was deleted, so it can be logged again.',
  schema: {
    entry_id: z.uuid().describe('The entry, by its id from get_food_day or log_food.'),
    confirm: z.literal(true).describe('The user agreed to delete this entry.')
  },
  handler: async ({ entry_id }) => {
    const { entry } = await call('remove', { id: entry_id })
    const { entry_id: _gone, ...was } = entryView(entry)
    return { deleted: true, date: entry.date, meal_id: entry.mealSlot, entry: was, ...(await dayNow(entry.date)) }
  }
})

export const FOOD_WRITE_TOOLS = [logFood, updateFoodEntry, deleteFoodEntry]
