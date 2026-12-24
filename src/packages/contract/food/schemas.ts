/* What nutrition's operations take, as Zod schemas: the input of the `food.*` procedures (the API's trpc/food/router.ts).
   The food package imports these rather than keeping its own, so the two cannot drift apart. Every
   field has a .describe(), as in the API's trpc/schemas.ts.

   Only Zod here, and nothing of nutrition's: this file runs in the API before nutrition's bundle is
   loaded, and is bundled into it as well. What needs nutrition's own tables (a nutrient it knows, a
   country Open Food Facts has) it checks itself, behind the schema. */
import { z } from 'zod'

const day = z.iso.date()
const weekdays = z.array(z.number().int().min(0).max(6)).max(7)
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
/** The lengths a supplement's reminder can offer: core/food-reminders.ts SNOOZE_CHOICES. */
const snooze = z
  .array(z.literal([15, 30, 60]))
  .max(3)
  .nullish()
/** A value per 100 g, per 100 ml or per serving, by nutrient code. */
const nutrients = (max?: number) =>
  z.record(z.string(), max === undefined ? z.number().min(0) : z.number().min(0).max(max))
const NUTRIENTS =
  'Amounts by nutrient code: energy in kcal, protein, carbohydrate and fat in g. One left out is unknown, not zero.'

/** Sent twice (a retry after a lost answer), a write with the same key is done once. */
export const retryKey = z
  .string()
  .trim()
  .max(100)
  .optional()
  .describe('A unique id of this tap: sent again with the same key, the write is done once and answered the same.')

const id = (what: string) => z.object({ id: z.string().min(1).describe(`The id of the ${what}.`) })
export const entryIdInput = id('diary entry')
export const foodIdInput = id('food')
export const servingIdInput = id('portion, from food.servings.list')
export const savedMealIdInput = id('saved meal')
export const recipeIdInput = id('recipe')
export const supplementIdInput = id('supplement')
export const stackIdInput = id('stack item, from food.stack.list')
export const intakeIdInput = id('intake')

export const dayInput = z.object({
  date: day.describe('The day on the device, YYYY-MM-DD. A food day starts at midnight where the person is.')
})
export const foodWeightInput = dayInput.extend({
  from: day
    .optional()
    .describe('The first day to answer, YYYY-MM-DD. Left out: everything. The verdict reads the same weeks either way.')
})
/** A stretch of days, both ends included. */
export const daysInput = z.object({
  from: day.describe('The first day, YYYY-MM-DD.'),
  to: day.describe('The last day, included, YYYY-MM-DD.')
})
export const rangeSchema = daysInput
  .refine(r => r.from <= r.to, 'from must be before to')
  // oxlint-disable-next-line forklift/no-hand-made-days -- both at midnight UTC, so exact; this package has no core
  .refine(r => (Date.parse(r.to) - Date.parse(r.from)) / 86_400_000 <= 731, 'Range is limited to two years')

// --------------------------------------------------------------------- diary --

export const answerGapInput = z.object({
  date: day.describe('The day, YYYY-MM-DD.'),
  mealSlot: z.string().min(1).max(32).describe('The meal with nothing in it, by its id in the settings.'),
  answer: z
    .enum(['skipped', 'unknown'])
    .nullable()
    .describe('skipped: not eaten. unknown: eaten, and no longer known. null takes the answer back.')
})

const mealSlot = z.string().min(1).max(32)
const MEAL = 'The meal, by its id in the settings (breakfast, lunch, dinner, snacks, ...), or drinks.'
const unit = z.string().min(1).max(64) // "serving:u-<uuid>" for a portion of your own
const UNIT = "What the amount counts: g, ml, oz, ..., 'serving', or 'serving:<id>' for one of the food's portions."
const amount = z.number().positive().max(100000)

const entryServing = z.object({
  id: z.string().max(40).describe('The portion’s id within the food.'),
  label: z.string().max(80).describe('What the portion is called, such as "1 slice".'),
  quantity: z.number().positive().describe('How much one portion is, in `unit`.'),
  unit: z.enum(['g', 'ml', 'serving']).describe('What `quantity` counts.')
})

/** A snapshot sent by the client, for products that may not be stored (commercial lookups). */
const clientSnapshot = z.object({
  name: z.string().trim().min(1).max(200).describe('The food’s name.'),
  brand: z.string().max(120).nullish().describe('Its brand, if any.'),
  source: z.string().max(40).describe('Where the numbers come from, such as off, usda or custom.'),
  sourceId: z.string().max(80).nullish().describe('Its id at that source.'),
  basisUnit: z.enum(['g', 'ml', 'serving']).describe('What the nutrients are per: 100 g, 100 ml or 1 serving.'),
  nutrients: nutrients().describe(NUTRIENTS),
  servings: z.array(entryServing).max(20).default([]).describe('The food’s portions.'),
  defaultServingId: z.string().max(40).nullish().describe('The portion offered first.'),
  density: z.number().positive().max(20).nullish().describe('What a ml of it weighs in g, if known.'),
  license: z.string().max(80).nullish().describe('The licence of the data.'),
  attribution: z.string().max(300).nullish().describe('Who to credit for the data.')
})

const quickEntry = z.object({
  name: z.string().trim().min(1).max(200).describe('What it was.'),
  nutrients: nutrients(100000).describe('Amounts by nutrient code, for the whole portion.'),
  weightG: z.number().positive().max(100000).nullish().describe('What the whole portion weighs in grams, if known.')
})

export const addEntrySchema = z.object({
  date: day.describe('The day it was eaten, on the device, YYYY-MM-DD.'),
  mealSlot: mealSlot.describe(MEAL),
  amount: amount.describe('How much, in `unit`.'),
  unit: unit.describe(UNIT),
  sourceKind: z
    .enum(['search', 'barcode', 'recent', 'favourite', 'custom', 'recipe', 'ai_photo', 'copy', 'saved_meal', 'drink'])
    .default('search')
    .describe('How it was picked.'),
  foodId: z.uuid().nullish().describe('The catalogue food eaten. Give this, recipeId, custom or snapshot.'),
  recipeId: z.uuid().nullish().describe('The recipe eaten.'),
  custom: quickEntry
    .nullish()
    .describe('A quick entry: a name and the numbers of the whole portion, logged as 1 serving.'),
  snapshot: clientSnapshot.nullish().describe('A food that is not in the catalogue, with its numbers.'),
  estimated: z.boolean().default(false).describe('True when the numbers are a guess, not weighed.'),
  note: z.string().max(500).nullish().describe('A note on the entry.')
})
export const addEntryInput = addEntrySchema.extend({ key: retryKey })

const recipeIngredients = z
  .array(
    z.object({
      foodId: z.uuid().describe('The catalogue food.'),
      amount: amount.describe('How much of it, in `unit`.'),
      unit: z.string().min(1).max(40).describe(UNIT)
    })
  )
  .min(1)
  .max(60)
  .describe('What goes in, in order.')

/** What went into one logged recipe: the recipe itself stays as it is. */
const madeSchema = z.object({
  servings: z.number().positive().max(100).describe('How many servings it made.'),
  cookedWeightG: z
    .number()
    .positive()
    .max(100000)
    .nullish()
    .describe('What the cooked dish weighed, in g, when known.'),
  ingredients: recipeIngredients
})

export const updateEntrySchema = z.object({
  amount: amount.optional().describe('The new amount, in `unit`.'),
  unit: unit.optional().describe(UNIT),
  mealSlot: mealSlot.optional().describe('The meal to move it to, by id.'),
  date: day.optional().describe('The day to move it to, YYYY-MM-DD.'),
  note: z.string().max(500).nullish().describe('A note on the entry; null removes it.'),
  estimated: z.boolean().optional().describe('True when the numbers are a guess, not weighed.'),
  custom: quickEntry
    .optional()
    .describe('A quick entry’s new name and numbers, for the whole portion. Its amount starts over as that portion.'),
  recipe: madeSchema
    .optional()
    .describe('What went into a logged recipe this time. Only this entry changes, at the amount it has.')
})
export const updateEntryInput = updateEntrySchema.extend(entryIdInput.shape).extend({
  agoMs: z
    .number()
    .int()
    .min(0)
    .max(1e13)
    .optional()
    .describe(
      'For a change that waited on the device: how long ago it was made, in ms. An entry changed since then stays as it is, and is answered as it is. Left out: made now.'
    )
})

/** One thing of a meal a token logs: a food, a recipe, a saved meal or a quick entry. */
const mealItem = addEntrySchema
  .pick({ foodId: true, recipeId: true, custom: true, estimated: true })
  .extend({
    savedMealId: z.uuid().nullish().describe('The saved meal to log, whole; it has its own amounts.'),
    amount: amount.default(1).describe('How much, in `unit`. A saved meal and a quick entry have no amount.'),
    unit: unit.default('serving').describe(UNIT)
  })
  .refine(
    i => [i.foodId, i.recipeId, i.custom, i.savedMealId].filter(Boolean).length === 1,
    'give one of foodId, recipeId, custom or savedMealId'
  )
export const logMealInput = z.object({
  date: day.describe('The day it was eaten, YYYY-MM-DD.'),
  mealSlot: mealSlot.describe(MEAL),
  items: z.array(mealItem).min(1).max(30).describe('What was eaten. All of it is logged, or nothing.'),
  dryRun: z.boolean().default(false).describe('True to answer what would be logged without saving it.'),
  digest: z
    .string()
    .max(40)
    .optional()
    .describe('The digest a dry run answered: saves only if the same would still be logged, else a 409 `changed`.'),
  key: retryKey
})

export const duplicateEntrySchema = z.object({
  date: day.optional().describe('The day the copy goes on; the entry’s own when left out.'),
  mealSlot: z.string().max(32).optional().describe('The meal the copy goes in; the entry’s own when left out.')
})
export const duplicateEntryInput = duplicateEntrySchema.extend(entryIdInput.shape).extend({ key: retryKey })

export const copySchema = z.object({
  fromDate: day.describe('The day to copy from, YYYY-MM-DD.'),
  toDate: day.describe('The day to copy to, YYYY-MM-DD.'),
  fromMeal: z.string().max(32).optional().describe('The meal to copy; the whole day when left out.'),
  toMeal: z.string().max(32).optional().describe('The meal the copies go in; the same one when left out.')
})
export const copyInput = copySchema.extend({ key: retryKey })

// --------------------------------------------------------------- saved meals --

export const savedMealSchema = z.object({
  name: z.string().trim().min(1).max(80).describe('What to call the meal.'),
  entryIds: z.array(z.uuid()).min(1).max(40).describe('The diary entries it is made from.')
})
export const logSavedMealSchema = z.object({
  date: day.describe('The day to log it on, YYYY-MM-DD.'),
  mealSlot: z.string().max(32).describe(MEAL)
})
export const updateSavedMealSchema = z.object({
  name: z.string().trim().min(1).max(80).describe('What to call the meal.'),
  items: z
    .array(
      z
        .object({
          at: z.number().int().min(0).optional().describe('Which of the meal’s foods this is now, from 0.'),
          foodId: z.uuid().optional().describe('A catalogue food to add.'),
          amount: amount.describe('How much, in `unit`.'),
          unit: unit.describe(UNIT)
        })
        .refine(i => (i.at === undefined) !== (i.foodId === undefined), 'give one of at or foodId')
    )
    .min(1)
    .max(40)
    .describe('All its foods, in order. One left out is taken out of the meal.')
})
export const createSavedMealInput = savedMealSchema.extend({ key: retryKey })
export const updateSavedMealInput = updateSavedMealSchema.extend(savedMealIdInput.shape)
export const duplicateSavedMealInput = savedMealIdInput.extend({
  name: z.string().trim().min(1).max(80).describe('What to call the copy.'),
  key: retryKey
})
export const logSavedMealInput = logSavedMealSchema.extend(savedMealIdInput.shape).extend({ key: retryKey })

// --------------------------------------------------------------------- foods --

export const searchFoodsInput = z.object({
  q: z.string().trim().max(120).default('').describe('The words to look for; empty lists foods without a search.'),
  page: z.number().int().min(1).max(500).default(1).describe('Which page of the results, from 1.'),
  pageSize: z.number().int().min(1).max(50).default(20).describe('Foods per page.'),
  sort: z
    .enum(['relevance', 'protein'])
    .default('relevance')
    .describe('relevance, or protein for the most protein per kcal first.'),
  category: z.string().trim().max(80).optional().describe('Only foods of this group, from food.foods.categories.'),
  mine: z.boolean().default(false).describe('Only the foods this person added.'),
  remember: z.boolean().default(false).describe('Keep the words among the recent searches.')
})
export const frequentFoodsInput = z.object({
  today: day.describe('Today on the device, YYYY-MM-DD: days planned ahead of it do not count.'),
  meal: z
    .string()
    .regex(/^[a-z0-9_-]{1,32}$/)
    .optional()
    .describe('Count this meal only, by id.')
})
export const externalSearchInput = z.object({
  provider: z.enum(['off', 'usda']).describe('off for Open Food Facts, usda for USDA FoodData Central.'),
  q: z.string().trim().min(2).max(120).describe('The words to look for.'),
  inCountry: z.boolean().optional().describe('Only products sold in the country set in the settings (Open Food Facts).')
})
export const describeInput = z.object({
  text: z
    .string()
    .trim()
    .min(2)
    .max(1000)
    .describe('What was eaten in words, such as "2 eggs, a banana and 200 g skyr".')
})
const BARCODE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'unknown'] as const
export const barcodeFormatSchema = z.object({
  format: z.enum(BARCODE_FORMATS).optional().describe('What kind of code the scanner read, when it knows.')
})
export const barcodeInput = barcodeFormatSchema.extend({
  code: z.string().min(1).max(64).describe('The digits of the barcode, scanned or typed.')
})

export const contributionSchema = z.object({
  name: z.string().trim().min(1).max(200).describe('The food’s name.'),
  brand: z.string().trim().max(120).nullish().describe('Its brand, if any.'),
  category: z.string().trim().max(120).nullish().describe('A group to file it under.'),
  barcode: z.string().trim().max(20).nullish().describe('Its EAN or UPC, digits only.'),
  basisUnit: z.enum(['g', 'ml']).describe('Whether the nutrients are per 100 g or per 100 ml.'),
  nutrients: nutrients(100000).describe(`${NUTRIENTS} Energy is required.`),
  servings: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(80).describe('What the portion is called, such as "1 slice".'),
        quantity: z.number().positive().max(100000).describe('How much one portion is, in `unit`.'),
        unit: z.enum(['g', 'ml']).describe('What `quantity` counts.')
      })
    )
    .max(10)
    .default([])
    .describe('Its portions, the first one offered first.'),
  packageQuantity: z.number().positive().max(1_000_000).nullish().describe('What the whole pack holds, in g or ml.'),
  density: z.number().positive().max(5).nullish().describe('Grams per ml, when known.'),
  ingredientsText: z.string().max(4000).nullish().describe('The ingredients as the pack lists them.'),
  copyOf: z
    .uuid()
    .nullish()
    .describe(
      'The catalogue food this is a corrected copy of. It may share its barcode, and takes its place in search, the pantry, favourites and recipes; days logged keep their numbers.'
    )
})
export const updateFoodInput = contributionSchema.extend(foodIdInput.shape)
export const markDuplicateSchema = z.object({
  duplicateOf: z
    .uuid()
    .nullable()
    .describe('The food it is a copy of: it then leaves search and lists. Null clears that.')
})
export const markDuplicateInput = markDuplicateSchema.extend(foodIdInput.shape)

export const setFavouriteInput = z.object({
  foodId: z.string().min(1).describe('The food.'),
  on: z.boolean().describe('True to make it a favourite, false to stop.')
})

/** A food by its id, or whatever has this barcode: one of the two. */
const pantryWhat = z.object({
  foodId: z.uuid().optional().describe('The food. Give this or barcode.'),
  barcode: z.string().min(1).max(64).optional().describe('The digits of a barcode, scanned or typed.'),
  format: barcodeInput.shape.format
})
const ONE_OF = 'Give a foodId or a barcode'
export const putPantryInput = pantryWhat.refine(p => !p.foodId !== !p.barcode, ONE_OF)
export const takePantryInput = pantryWhat
  .extend({
    forget: z
      .boolean()
      .optional()
      .describe('True to take it off the list for good. When left out it is kept as used up.')
  })
  .refine(p => !p.foodId !== !p.barcode, ONE_OF)

/** What someone wrote about a food. Empty takes the note away. */
export const foodNoteInput = z.object({
  foodId: z.uuid().describe('The food.'),
  note: z.string().trim().max(2000).describe('The whole note, in plain words. Empty deletes it.')
})
const pictureFile = z.object({
  hash: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .describe('The SHA-256 of the file, sent before to PUT /api/media/{hash}.'),
  mime: z.enum(['image/webp', 'image/jpeg', 'image/png']).describe('What kind of picture it is.'),
  size: z.number().int().positive().max(100_000_000).describe('Its size in bytes.'),
  width: z.number().int().positive().max(20000).describe('In pixels.'),
  height: z.number().int().positive().max(20000).describe('In pixels.')
})
export const addPictureInput = z.object({
  foodId: z.uuid().describe('The food it is a picture of.'),
  picture: pictureFile
    .extend({ poster: pictureFile.nullish().describe('The same picture, small, for lists.') })
    .describe('The picture as the app made it: smaller than the photo, without its place.')
})
export const removePictureInput = z.object({
  foodId: z.uuid().describe('The food.'),
  hash: pictureFile.shape.hash.describe('The picture, by its hash.')
})

export const userServingSchema = z.object({
  foodId: z.uuid().describe('The food the portion is of.'),
  label: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .describe('What to call it, such as "my scoop". The same name again replaces it.'),
  quantity: z.number().positive().max(10000).describe('How much it is, in `unit`.'),
  unit: z.enum(['g', 'ml']).describe('What `quantity` counts.')
})

/** What a volume of a food weighs, said by the person (@forklift/core/food-volume works out the rest). */
export const volumeWeightInput = z.object({
  foodId: z.uuid().describe('The food.'),
  amount: z.number().positive().max(10000).describe('How much of it was weighed, in `unit`: 0.5 for half a cup.'),
  unit: z.enum(['ml', 'cl', 'dl', 'l', 'fl_oz', 'cup', 'tbsp', 'tsp']).describe('What `amount` counts.'),
  grams: z.number().positive().max(100_000).nullable().describe('What that weighs, in g. Null forgets the answer.')
})

// the limits are core's (food-names.ts); the food package's own-names test holds the two together
const foodName = z
  .string()
  .trim()
  .min(1)
  .max(60)
  // the app shows them in one line with commas between; and a name is one line of text wherever it goes
  .regex(/^[^,;\p{Cc}]+$/u, 'a name has no comma, semicolon or line break')
  .regex(/[\p{L}\p{N}]/u, 'a name needs a letter or a digit')
/** A person's own names for a food (@forklift/core/food-names says what a search finds by them). */
export const foodNamesInput = z.object({
  foodId: z.uuid().describe('The food.'),
  names: z
    .array(foodName)
    .max(8)
    .describe('All names of the person’s own for it, in place of the ones before. None takes them away.')
})

const written = {
  dryRun: z.boolean().default(false).describe('True to answer what would be saved without saving it.'),
  digest: z
    .string()
    .max(40)
    .optional()
    .describe('The digest a dry run answered. A save needs it, and is refused when it would save something else.'),
  key: retryKey
}
/** What a token writes about a food: a food of the person's own, a portion of theirs, what a volume of it weighs, or names of their own for it. */
export const writeFoodInput = z
  .discriminatedUnion('what', [
    z.strictObject({
      what: z.literal('food').describe('A new food, or with `id` a correction of one.'),
      id: z
        .uuid()
        .optional()
        .describe(
          'The food to correct: of the catalogue’s this makes the person’s own version. A new food when left out.'
        ),
      name: contributionSchema.shape.name.optional(),
      brand: contributionSchema.shape.brand,
      barcode: contributionSchema.shape.barcode,
      values: z
        .strictObject({
          amount: amount.describe('How much food the values are for: 100, or the size of the serving on the label.'),
          unit: z.enum(['g', 'ml']).describe('What `amount` counts.'),
          nutrients: z
            .record(z.string(), z.number().min(0).max(100000).nullable())
            .describe(`${NUTRIENTS} Null makes one unknown. Of a food that is there, the others stay.`)
        })
        .optional()
        .describe('What is in it. A new food needs its energy.'),
      servings: contributionSchema.shape.servings
        .unwrap()
        .optional()
        .describe('Its portions, the first one offered first. Of a food that is there they stay when left out.'),
      packageQuantity: contributionSchema.shape.packageQuantity,
      ...written
    }),
    z.strictObject({
      what: z.literal('portion').describe('A portion of the person’s own, beside the food.'),
      ...userServingSchema.shape,
      ...written
    }),
    z.strictObject({
      what: z.literal('volume').describe('What a volume of the food weighs, as the person measured it.'),
      ...volumeWeightInput.shape,
      grams: volumeWeightInput.shape.grams.unwrap().describe('What that weighs, in g.'),
      ...written
    }),
    z.strictObject({
      what: z.literal('names').describe('Names of the person’s own for the food, which they find it by.'),
      foodId: foodNamesInput.shape.foodId,
      add: z.array(foodName).max(8).default([]).describe('Names to add.'),
      remove: z.array(foodName).max(8).default([]).describe('Names to take away.'),
      ...written
    })
  ])
  .refine(w => w.what !== 'names' || w.add.length + w.remove.length > 0, 'give a name to add or to remove')
  .refine(w => w.what !== 'food' || w.id || (w.name && w.values), 'a new food needs a name and values')
  .refine(w => w.dryRun || w.digest, 'a save needs the digest of its dry run')

// ------------------------------------------------------------------- recipes --

export const recipeSchema = z.object({
  name: z.string().trim().min(1).max(120).describe('The recipe’s name.'),
  servings: z.number().positive().max(100).describe('How many servings it makes.'),
  cookedWeightG: z.number().positive().max(100000).nullish().describe('What the cooked dish weighs, in g, when known.'),
  notes: z.string().max(4000).nullish().describe('Notes, such as how it is made.'),
  ingredients: recipeIngredients
})
export const replaceSchema = z.object({
  date: day.describe('The day of the meal, YYYY-MM-DD.'),
  mealSlot: mealSlot.describe(MEAL),
  entryIds: z.array(z.uuid()).min(1).max(60).describe('The entries the recipe takes the place of.')
})
export const createRecipeSchema = recipeSchema.extend({
  replace: replaceSchema
    .optional()
    .describe('Puts one serving of the new recipe in the diary instead of these entries.')
})
export const createRecipeInput = createRecipeSchema.extend({ key: retryKey })
export const updateRecipeInput = recipeSchema.extend(recipeIdInput.shape)
/** One line of a recipe a token writes: a food with its amount, or the words of a list, for the server to match. */
const recipeLine = z.union([
  z.strictObject({
    foodId: z.uuid().describe('The food.'),
    amount: amount.describe('How much of it, in `unit`.'),
    unit: unit.describe(UNIT)
  }),
  z.strictObject({
    text: z.string().trim().min(1).max(200).describe('A line of an ingredient list, such as "2 cups rolled oats".')
  })
])
/** A recipe as a token writes it. Of one that is there, what is left out stays as it is. */
export const writeRecipeInput = z
  .object({
    id: z.uuid().optional().describe('The recipe to change; a new one when left out.'),
    name: recipeSchema.shape.name.optional(),
    servings: recipeSchema.shape.servings.optional(),
    cookedWeightG: recipeSchema.shape.cookedWeightG,
    ingredients: z.array(recipeLine).min(1).max(60).optional().describe('Everything that goes in, in order.'),
    ...written
  })
  .refine(r => r.id || (r.name && r.servings && r.ingredients), 'a new recipe needs name, servings and ingredients')
  .refine(r => r.dryRun || r.digest, 'a save needs the digest of its dry run')
export const importRecipeSchema = z.union([
  z.object({ url: z.string().trim().min(8).max(2000).describe('The address of a recipe page.') }),
  z.object({ text: z.string().trim().min(2).max(20000).describe('A pasted list of ingredients, one a line.') })
])

// ------------------------------------------------------------------- targets --

export const targetsSchema = z.object({
  effectiveFrom: day.describe('The first day they hold, YYYY-MM-DD. That day’s own are replaced.'),
  targets: z
    .object({
      energy: z.number().min(0).max(20000).optional().describe('kcal a day.'),
      protein: z.number().min(0).max(1000).optional().describe('g a day.'),
      carbohydrate: z.number().min(0).max(2000).optional().describe('g a day.'),
      fat: z.number().min(0).max(1000).optional().describe('g a day.'),
      fibre: z.number().min(0).max(300).optional().describe('g a day.'),
      sugars: z.number().min(0).max(1000).optional().describe('g a day, at most.'),
      sodium: z.number().min(0).max(20000).optional().describe('mg a day, at most.'),
      water: z.number().min(0).max(10000).optional().describe('ml a day.')
    })
    .describe('The daily targets; one left out is not set.')
})
export const decideSchema = z.object({
  action: z
    .enum(['accept', 'edit', 'skip'])
    .describe('Take the proposal, take it as changed in `targets`, or leave it.'),
  targets: z
    .object({
      energy: z.number().min(800).max(10000).describe('kcal a day.'),
      protein: z.number().min(0).max(1000).describe('g a day.'),
      carbohydrate: z.number().min(0).max(2000).describe('g a day.'),
      fat: z.number().min(0).max(1000).describe('g a day.')
    })
    .optional()
    .describe('Only for edit: the targets as the person changed them.')
})
export const decideInput = decideSchema.extend({
  date: day.describe('Today on the device, YYYY-MM-DD.')
})

// ------------------------------------------------------------------ settings --

/** The settings the app writes. Nutrition keeps more (its updateMeSchema extends this). */
export const settingsSchema = z.object({
  mealSlots: z
    .array(
      z.object({
        id: z
          .string()
          .regex(/^[a-z0-9_-]{1,32}$/)
          .describe('The meal’s id, which entries are filed under.'),
        name: z.string().trim().min(1).max(40).describe('What it is called.'),
        proteinMeal: z
          .boolean()
          .optional()
          .describe('Whether it counts toward the protein meals goal. Left out, the stored choice stays.')
      })
    )
    .min(1)
    .max(10)
    .optional()
    .describe('The day’s meals, in order.'),
  dayTargets: z
    .object({
      enabled: z.boolean().describe('Whether training days have targets of their own.'),
      source: z
        .enum(['weekdays', 'gym', 'opengym', 'custom'])
        .describe('Which days count as training: fixed weekdays, the workouts and plan (gym), or a week set by hand.'),
      weekdays: weekdays.transform(w => [...new Set(w)]).describe('The training weekdays, 0 = Sunday to 6 = Saturday.'),
      extraKcal: z.number().int().min(50).max(1000).describe('kcal more on a training day.'),
      perDay: z
        .array(z.number().int().min(-1500).max(1500))
        .length(7)
        .optional()
        .describe('For custom: kcal more or less on each weekday, Sunday first.')
    })
    .optional()
    .describe('Targets on training and rest days.'),
  checkIn: z
    .object({
      kgPerWeek: z.number().min(-1.5).max(1).optional().describe('The pace in kg a week; negative loses.'),
      pctPerWeek: z
        .number()
        .min(-1.5)
        .max(1)
        .optional()
        .describe('The pace in % of body weight a week; it wins over kgPerWeek.'),
      paused: z.boolean().optional().describe('True while the weekly check-in is off.'),
      taper: z.boolean().optional().describe('False to keep the full pace up to the goal weight.')
    })
    .optional()
    .describe('The weekly check-in.'),
  dayStartHour: z
    .number()
    .int()
    .min(0)
    .max(6)
    .optional()
    .describe('Kept for older apps: a food day starts at midnight.'),
  macroPerKg: z
    .object({
      protein: z.number().min(0.5).max(4).optional().describe('g of protein per kg of body weight.'),
      fat: z.number().min(0.3).max(2.5).optional().describe('g of fat per kg of body weight.')
    })
    .nullable()
    .optional()
    .describe('Macros set by body weight; null goes back to the suggested ones.'),
  nutrientRefs: z
    .record(z.string(), z.number().positive().max(100000))
    .optional()
    .describe('A reference of one’s own for a vitamin or mineral, by nutrient code, instead of the standard one.'),
  mealPlan: z
    .array(
      z.object({
        id: z
          .string()
          .regex(/^[a-z0-9]{1,12}$/)
          .describe('A short id of this line.'),
        mealId: z.uuid().describe('The saved meal.'),
        slot: z
          .string()
          .regex(/^[a-z0-9_-]{1,32}$/)
          .describe('The meal it goes in, by id.'),
        days: weekdays.describe('On which weekdays, 0 = Sunday to 6 = Saturday.'),
        skip: z.array(day).max(40).optional().describe('Dates to leave it out, though their weekday is on.')
      })
    )
    .max(80)
    .optional()
    .describe('Saved meals planned on weekdays.'),
  profile: z
    .object({
      goal: z.enum(['lose', 'maintain', 'gain', 'recomp']).describe('What the diet is for.'),
      pace: z.enum(['easy', 'normal', 'fast']).optional().describe('How fast.'),
      sex: z.enum(['male', 'female', 'other']).describe('For the energy formula.'),
      calcAs: z
        .enum(['male', 'female'])
        .optional()
        .describe('With sex other: which formula to use; the average of both when left out.'),
      birthYear: z.number().int().min(1900).max(2100).describe('The year of birth.'),
      heightCm: z.number().min(50).max(260).describe('Height in cm.'),
      everyday: z.enum(['sitting', 'mixed', 'active']).describe('How active the day is apart from training.'),
      trainingDays: z.number().int().min(0).max(7).describe('Training days a week.'),
      restingKcal: z
        .number()
        .min(600)
        .max(5000)
        .optional()
        .describe('A measured resting energy, used instead of the formula.')
    })
    .optional()
    .describe('The answers the first targets are worked out from.')
})
export const updateMeInput = z.object({
  unitSystem: z.enum(['metric', 'imperial']).optional().describe('Metric or imperial units.'),
  energyUnit: z.enum(['kcal', 'kj']).optional().describe('Show energy in kcal or kJ.'),
  settings: settingsSchema.optional().describe('The settings to change. Each one given replaces that setting whole.')
})

// ----------------------------------------------------------------- analytics --

export const nutrientSourcesInput = z.object({
  nutrient: z.string().min(1).max(40).describe('The vitamin or mineral, by nutrient code, such as iron or vitamin_d.'),
  per: z
    .enum(['100g', '100kcal'])
    .default('100g')
    .describe('Rank catalogue foods by amount per 100 g or per 100 kcal.'),
  date: day.describe('Today on the device, YYYY-MM-DD.')
})

// --------------------------------------------------------------- supplements --

export const searchSupplementsInput = z.object({
  q: z.string().trim().max(120).default('').describe('The words to look for; empty lists the newest.'),
  page: z.number().int().min(1).max(200).default(1).describe('Which page of the results, from 1.'),
  pageSize: z.number().int().min(1).max(50).default(20).describe('Products per page.')
})
export const searchDsldInput = z.object({
  q: z.string().trim().min(2).max(120).describe('The words to look for in the NIH label database.')
})
export const importDsldInput = z.object({
  labelId: z.string().min(1).describe('The label’s id in the NIH database, from food.supplements.searchDsld.')
})

const supplementIngredient = z.object({
  name: z.string().trim().min(1).max(160).describe('The ingredient as the label names it.'),
  amount: z.number().min(0).max(1_000_000).nullable().describe('How much is in one serving; null when not stated.'),
  unit: z.string().max(20).nullable().describe('The unit of `amount`, such as mg, µg or g.'),
  form: z.string().max(160).nullish().describe('The chemical form, such as magnesium citrate.'),
  amountBasis: z
    .enum(['nutrient', 'compound', 'ingredient'])
    .describe('Whether the amount is of the nutrient itself, of the compound holding it, or of another ingredient.'),
  nutrientCode: z.string().max(40).nullish().describe('The nutrient it counts as, by code.'),
  compoundId: z.string().max(60).nullish().describe('The compound, from food.supplements.compounds.'),
  declaredElemental: z
    .object({
      amount: z.number().min(0).describe('The elemental amount the label states.'),
      unit: z.string().max(20).describe('Its unit.')
    })
    .nullish()
    .describe('The elemental amount, when the label states it beside the compound’s.'),
  notes: z.string().max(500).nullish().describe('A note on the line.')
})
export const userSupplementSchema = z.object({
  brand: z.string().trim().max(120).nullish().describe('Its brand, if any.'),
  name: z.string().trim().min(1).max(200).describe('The product’s name.'),
  category: z
    .enum(['creatine', 'protein', 'preworkout', 'electrolyte', 'vitamin', 'mineral', 'multivitamin', 'omega3', 'other'])
    .describe('What kind of supplement it is.'),
  form: z.enum(['powder', 'capsule', 'tablet', 'softgel', 'liquid', 'gummy', 'other']).describe('What it comes as.'),
  servingQuantity: z.number().positive().max(1000).describe('How much one serving is, in `servingUnit`.'),
  servingUnit: z.string().trim().min(1).max(20).describe('What a serving is counted in, such as capsule or g.'),
  servingWeightG: z.number().positive().max(1000).nullish().describe('What one serving weighs, in g, when known.'),
  servingsPerContainer: z.number().positive().max(10000).nullish().describe('Servings in the pack.'),
  barcode: z.string().max(20).nullish().describe('Its EAN or UPC, digits only.'),
  ingredients: z.array(supplementIngredient).max(80).describe('The label’s lines, per serving.')
})
export const updateSupplementInput = userSupplementSchema.extend({
  ...supplementIdInput.shape,
  correctTaken: z
    .boolean()
    .optional()
    .describe('True to give every dose already taken this label too, as a correction. Otherwise they keep theirs.')
})

export const stackSchema = z.object({
  supplementId: z.uuid().describe('The product to take regularly.'),
  schedule: z
    .object({
      times: z.array(clock).max(6).describe('At which times of the day, HH:MM on the device.'),
      days: weekdays.describe('On which weekdays, 0 = Sunday to 6 = Saturday; empty for every day.'),
      servings: z.number().positive().max(50).describe('Servings per dose.')
    })
    .nullish()
    .describe('When it is taken; null for no schedule.'),
  snooze: snooze.describe(
    'For how many minutes its reminder can be snoozed; empty for no snooze, null for the usual lengths.'
  ),
  favourite: z.boolean().default(false).describe('Listed first.'),
  countsTowardTotals: z.boolean().default(true).describe('Whether its nutrients count in the day’s totals.'),
  notes: z.string().max(500).nullish().describe('A note on it.'),
  addedOn: day.optional().describe('The day it is added, on the device: its doses are due from then on.')
})
// Spelled out rather than stackSchema.partial(): a .default() survives .partial(), and would put
// `favourite` back to false on a change that says nothing about it.
export const stackUpdateSchema = z.object({
  schedule: stackSchema.shape.schedule.describe('When it is taken; null for no schedule.'),
  snooze: snooze.describe(
    'For how many minutes its reminder can be snoozed; empty for no snooze, null for the usual lengths.'
  ),
  favourite: z.boolean().optional().describe('Listed first.'),
  countsTowardTotals: z.boolean().optional().describe('Whether its nutrients count in the day’s totals.'),
  notes: z.string().max(500).nullish().describe('A note on it.'),
  active: z.boolean().optional().describe('False while it is paused.')
})
export const updateStackInput = stackUpdateSchema.extend(stackIdInput.shape)

export const intakeSchema = z.object({
  supplementId: z.uuid().describe('The product taken.'),
  servings: z.number().positive().max(50).describe('How many servings.'),
  date: day.describe('The day it counts on, on the device, YYYY-MM-DD.'),
  takenAt: z.iso
    .datetime({ offset: true })
    .optional()
    .describe('The instant it was taken, ISO 8601; now when left out.'),
  scheduledTime: clock.nullish().describe('The dose of the schedule this is, HH:MM: it is taken once a day.'),
  countsTowardTotals: z
    .boolean()
    .optional()
    .describe('Whether its nutrients count in the day’s totals; as the stack says when left out.'),
  notes: z.string().max(500).nullish().describe('A note on it.')
})
export const takeIntakeInput = intakeSchema.extend({ key: retryKey })
