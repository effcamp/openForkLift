/* Food as tRPC procedures (`food.*`), beside the REST routes under /api/nutrition/v1 that older apps
   call. Each runs one of nutrition's operations (ops.ts), the one its REST route runs, so both
   answer alike; the route is named above each. The owner's only. The export stays REST: it is a file.

   What would put a meal in a URL (`describe`), or stores all it finds (`external`), is a mutation, as
   its REST route is a POST. `barcode` and the NIH search are queries, so their answers can be kept,
   but they may go online and count against a limit, and a search with `remember` files its words: a
   client asks for these when the person does, and never refetches them by itself. */
import { router, sessionProcedure } from '../init.ts'
import {
  addEntryInput,
  barcodeInput,
  contributionSchema,
  copyInput,
  createRecipeInput,
  dayInput,
  daysInput,
  decideInput,
  describeInput,
  duplicateEntryInput,
  entryIdInput,
  externalSearchInput,
  foodIdInput,
  frequentFoodsInput,
  importDsldInput,
  importRecipeSchema,
  intakeIdInput,
  logSavedMealInput,
  markDuplicateInput,
  nutrientSourcesInput,
  rangeSchema,
  recipeIdInput,
  savedMealIdInput,
  createSavedMealInput,
  searchDsldInput,
  searchFoodsInput,
  searchSupplementsInput,
  servingIdInput,
  setFavouriteInput,
  stackIdInput,
  stackSchema,
  supplementIdInput,
  takeIntakeInput,
  targetsSchema,
  updateEntryInput,
  updateFoodInput,
  updateMeInput,
  updateRecipeInput,
  updateStackInput,
  updateSupplementInput,
  userServingSchema,
  userSupplementSchema
} from './schemas.ts'

/** The signed-in owner, with nutrition's operations at hand: a 403 for anyone else, a 503 until it
 * is ready. */
const food = sessionProcedure.use(({ ctx, next }) => next({ ctx: { food: ctx.ops.food(ctx.user) } }))

export const foodRouter = router({
  // The food settings.
  me: router({
    // GET /me
    get: food
      .meta({ description: 'The person’s food settings: units, meals, training days, the check-in, the plan.' })
      .query(({ ctx }) => ctx.food('me.get')),
    // PATCH /me
    update: food
      .meta({ description: 'Changes units and settings. Each setting given replaces that one whole.' })
      .input(updateMeInput)
      .mutation(({ ctx, input }) => ctx.food('me.update', input))
  }),
  // Daily targets.
  targets: router({
    // GET /me/targets
    get: food
      .meta({
        description: 'The targets that hold on a day, the ones set, whether it is a training day, and every change.'
      })
      .input(dayInput)
      .query(({ ctx, input }) => ctx.food('targets.get', input)),
    // PUT /me/targets
    set: food
      .meta({ description: 'Sets the daily targets from a day on.' })
      .input(targetsSchema)
      .mutation(({ ctx, input }) => ctx.food('targets.set', input))
  }),
  // The weekly check-in.
  checkIn: router({
    // GET /checkin
    get: food
      .meta({ description: 'The estimate of what the person burns, this week’s proposal and the check-ins before.' })
      .input(dayInput)
      .query(({ ctx, input }) => ctx.food('checkIn.get', input)),
    // POST /checkin
    decide: food
      .meta({ description: 'Accepts, edits or skips this week’s proposal.' })
      .input(decideInput)
      .mutation(({ ctx, input }) => ctx.food('checkIn.decide', input))
  }),
  // The diary.
  diary: router({
    // GET /diary/{date}
    day: food
      .meta({ description: 'One day: its meals with their entries, drinks, supplements and totals.' })
      .input(dayInput)
      .query(({ ctx, input }) => ctx.food('diary.day', input)),
    // GET /diary/companions
    companions: food
      .meta({ description: 'Per meal of a day, foods that usually come with what is already in it.' })
      .input(dayInput)
      .query(({ ctx, input }) => ctx.food('diary.companions', input)),
    // GET /diary/shopping
    shopping: food
      .meta({ description: 'Every food of the planned days in a range, added up by weight or volume.' })
      .input(daysInput)
      .query(({ ctx, input }) => ctx.food('diary.shopping', input)),
    // POST /diary/entries
    add: food
      .meta({ description: 'Logs a food, a recipe or a quick entry.' })
      .input(addEntryInput)
      .mutation(({ ctx, input }) => ctx.food('diary.add', input)),
    // PATCH /diary/entries/{id}
    update: food
      .meta({ description: 'Changes an entry’s amount, or moves it to another meal or day.' })
      .input(updateEntryInput)
      .mutation(({ ctx, input }) => ctx.food('diary.update', input)),
    // DELETE /diary/entries/{id}
    remove: food
      .meta({ description: 'Deletes an entry.' })
      .input(entryIdInput)
      .mutation(({ ctx, input }) => ctx.food('diary.remove', input)),
    // POST /diary/entries/{id}/duplicate
    duplicate: food
      .meta({ description: 'Logs an entry again, in its own meal or another.' })
      .input(duplicateEntryInput)
      .mutation(({ ctx, input }) => ctx.food('diary.duplicate', input)),
    // POST /diary/copy
    copy: food
      .meta({ description: 'Copies a meal, or a whole day, to another day.' })
      .input(copyInput)
      .mutation(({ ctx, input }) => ctx.food('diary.copy', input))
  }),
  // Saved meals.
  savedMeals: router({
    // GET /saved-meals
    list: food
      .meta({ description: 'The meals saved to log again, with their totals.' })
      .query(({ ctx }) => ctx.food('savedMeals.list')),
    // POST /saved-meals
    create: food
      .meta({ description: 'Saves diary entries as a meal to log again.' })
      .input(createSavedMealInput)
      .mutation(({ ctx, input }) => ctx.food('savedMeals.create', input)),
    // DELETE /saved-meals/{id}
    remove: food
      .meta({ description: 'Deletes a saved meal, and takes it out of the meal plan.' })
      .input(savedMealIdInput)
      .mutation(({ ctx, input }) => ctx.food('savedMeals.remove', input)),
    // POST /saved-meals/{id}/log
    log: food
      .meta({ description: 'Logs every food of a saved meal into a meal of a day.' })
      .input(logSavedMealInput)
      .mutation(({ ctx, input }) => ctx.food('savedMeals.log', input))
  }),
  // The catalogue and your own foods.
  foods: router({
    // GET /foods
    search: food
      .meta({ description: 'Searches the food catalogue, a page at a time.' })
      .input(searchFoodsInput)
      .query(({ ctx, input }) => ctx.food('foods.search', input)),
    // GET /foods/recent
    recent: food
      .meta({ description: 'The foods logged lately, newest first, each with its last portion.' })
      .query(({ ctx }) => ctx.food('foods.recent')),
    // GET /foods/frequent
    frequent: food
      .meta({ description: 'The foods logged most often in the last 90 days.' })
      .input(frequentFoodsInput)
      .query(({ ctx, input }) => ctx.food('foods.frequent', input)),
    // GET /foods/recent-searches
    recentSearches: food
      .meta({ description: 'The words searched lately, newest first.' })
      .query(({ ctx }) => ctx.food('foods.recentSearches')),
    // GET /foods/categories
    categories: food
      .meta({ description: 'The catalogue’s groups and how many foods each has, largest first.' })
      .query(({ ctx }) => ctx.food('foods.categories')),
    // GET /foods/{id}
    get: food
      .meta({ description: 'One food.' })
      .input(foodIdInput)
      .query(({ ctx, input }) => ctx.food('foods.get', input)),
    // POST /foods
    create: food
      .meta({ description: 'Adds a food of one’s own.' })
      .input(contributionSchema)
      .mutation(({ ctx, input }) => ctx.food('foods.create', input)),
    // PUT /foods/{id}
    update: food
      .meta({ description: 'Changes a food of one’s own. Days it was logged on keep their values.' })
      .input(updateFoodInput)
      .mutation(({ ctx, input }) => ctx.food('foods.update', input)),
    // DELETE /foods/{id}
    remove: food
      .meta({ description: 'Deletes a food of one’s own. Days it was logged on keep their values.' })
      .input(foodIdInput)
      .mutation(({ ctx, input }) => ctx.food('foods.remove', input)),
    // GET /foods/{id}/duplicates
    duplicates: food
      .meta({ description: 'Foods that look like the same one.' })
      .input(foodIdInput)
      .query(({ ctx, input }) => ctx.food('foods.duplicates', input)),
    // POST /foods/{id}/duplicate
    markDuplicate: food
      .meta({ description: 'Marks a food as a copy of another, or clears that.' })
      .input(markDuplicateInput)
      .mutation(({ ctx, input }) => ctx.food('foods.markDuplicate', input)),
    // POST /foods/external-search
    external: food
      .meta({ description: 'Searches Open Food Facts or USDA and keeps what it finds in the catalogue.' })
      .input(externalSearchInput)
      .mutation(({ ctx, input }) => ctx.food('foods.external', input)),
    // POST /foods/describe
    describe: food
      .meta({ description: 'Reads a meal in words into foods and amounts. Nothing is logged.' })
      .input(describeInput)
      .mutation(({ ctx, input }) => ctx.food('foods.describe', input)),
    // GET /barcode/{code}
    barcode: food
      .meta({
        description:
          'Looks a barcode up in the catalogue, then online. A miss and a code that is not one are answers, not errors.'
      })
      .input(barcodeInput)
      .query(({ ctx, input }) => ctx.food('foods.barcode', input)),
    // GET /sources
    sources: food
      .meta({ description: 'Where the food data comes from, and which sources are searched online.' })
      .query(({ ctx }) => ctx.food('foods.sources'))
  }),
  // Favourites.
  favourites: router({
    // GET /favourites
    list: food
      .meta({ description: 'The favourite foods, newest first.' })
      .query(({ ctx }) => ctx.food('favourites.list')),
    // PUT and DELETE /favourites/{foodId}
    set: food
      .meta({ description: 'Makes a food a favourite, or stops.' })
      .input(setFavouriteInput)
      .mutation(({ ctx, input }) => ctx.food('favourites.set', input))
  }),
  // Portions of your own.
  servings: router({
    // GET /me/servings
    list: food
      .meta({ description: 'The portions this person named, for every food.' })
      .query(({ ctx }) => ctx.food('servings.list')),
    // POST /me/servings
    add: food
      .meta({ description: 'Names an amount of a food as a portion.' })
      .input(userServingSchema)
      .mutation(({ ctx, input }) => ctx.food('servings.add', input)),
    // DELETE /me/servings/{id}
    remove: food
      .meta({ description: 'Deletes a portion. Entries logged with it keep it.' })
      .input(servingIdInput)
      .mutation(({ ctx, input }) => ctx.food('servings.remove', input))
  }),
  // Recipes.
  recipes: router({
    // GET /recipes
    list: food
      .meta({ description: 'The recipes, last changed first, with their nutrition.' })
      .query(({ ctx }) => ctx.food('recipes.list')),
    // GET /recipes/{id}
    get: food
      .meta({ description: 'One recipe, with its nutrition.' })
      .input(recipeIdInput)
      .query(({ ctx, input }) => ctx.food('recipes.get', input)),
    // POST /recipes
    create: food
      .meta({ description: 'Saves a recipe, and can put it in the diary in place of the foods it was made from.' })
      .input(createRecipeInput)
      .mutation(({ ctx, input }) => ctx.food('recipes.create', input)),
    // PUT /recipes/{id}
    update: food
      .meta({ description: 'Changes a recipe. Days it was logged on keep their values.' })
      .input(updateRecipeInput)
      .mutation(({ ctx, input }) => ctx.food('recipes.update', input)),
    // DELETE /recipes/{id}
    remove: food
      .meta({ description: 'Deletes a recipe. Days it was logged on keep their values.' })
      .input(recipeIdInput)
      .mutation(({ ctx, input }) => ctx.food('recipes.remove', input)),
    // POST /recipes/import
    import: food
      .meta({ description: 'Reads a recipe page or a pasted list into a draft. Nothing is saved.' })
      .input(importRecipeSchema)
      .mutation(({ ctx, input }) => ctx.food('recipes.import', input))
  }),
  // What the numbers say.
  analytics: router({
    // GET /analytics/nutrients
    nutrients: food
      .meta({ description: 'Vitamins and minerals over a range: a day’s average against the reference.' })
      .input(rangeSchema)
      .query(({ ctx, input }) => ctx.food('analytics.nutrients', input)),
    // GET /analytics/sources
    sources: food
      .meta({ description: 'Where to get more of one nutrient: the usual portions first, then foods rich in it.' })
      .input(nutrientSourcesInput)
      .query(({ ctx, input }) => ctx.food('analytics.sources', input)),
    // GET /analytics/history
    history: food
      .meta({ description: 'Each day of a range with what was eaten and its targets.' })
      .input(rangeSchema)
      .query(({ ctx, input }) => ctx.food('analytics.history', input))
  }),
  // Supplement products.
  supplements: router({
    // GET /supplements
    search: food
      .meta({ description: 'Searches the supplement catalogue.' })
      .input(searchSupplementsInput)
      .query(({ ctx, input }) => ctx.food('supplements.search', input)),
    // GET /supplements/{id}
    get: food
      .meta({ description: 'One supplement, with its label.' })
      .input(supplementIdInput)
      .query(({ ctx, input }) => ctx.food('supplements.get', input)),
    // POST /supplements
    create: food
      .meta({ description: 'Adds a product from its label.' })
      .input(userSupplementSchema)
      .mutation(({ ctx, input }) => ctx.food('supplements.create', input)),
    // PUT /supplements/{id}
    update: food
      .meta({ description: 'Changes a product of one’s own.' })
      .input(updateSupplementInput)
      .mutation(({ ctx, input }) => ctx.food('supplements.update', input)),
    // DELETE /supplements/{id}
    remove: food
      .meta({ description: 'Deletes a product of one’s own.' })
      .input(supplementIdInput)
      .mutation(({ ctx, input }) => ctx.food('supplements.remove', input)),
    // GET /supplements/compounds
    compounds: food
      .meta({ description: 'The chemical forms that can be turned into elemental amounts.' })
      .query(({ ctx }) => ctx.food('supplements.compounds')),
    // GET /supplements/dsld
    searchDsld: food
      .meta({ description: 'Searches the NIH supplement label database online.' })
      .input(searchDsldInput)
      .query(({ ctx, input }) => ctx.food('supplements.searchDsld', input)),
    // POST /supplements/dsld/{labelId}
    importDsld: food
      .meta({ description: 'Copies one label of the NIH database into the catalogue.' })
      .input(importDsldInput)
      .mutation(({ ctx, input }) => ctx.food('supplements.importDsld', input))
  }),
  // The supplements taken regularly.
  stack: router({
    // GET /stack
    list: food
      .meta({ description: 'The stack, with the doses due on a day and which are taken.' })
      .input(dayInput)
      .query(({ ctx, input }) => ctx.food('stack.list', input)),
    // POST /stack
    add: food
      .meta({ description: 'Puts a product in the stack, or sets it again.' })
      .input(stackSchema)
      .mutation(({ ctx, input }) => ctx.food('stack.add', input)),
    // PATCH /stack/{id}
    update: food
      .meta({ description: 'Changes a product’s schedule, or pauses it.' })
      .input(updateStackInput)
      .mutation(({ ctx, input }) => ctx.food('stack.update', input)),
    // DELETE /stack/{id}
    remove: food
      .meta({ description: 'Takes a product out of the stack.' })
      .input(stackIdInput)
      .mutation(({ ctx, input }) => ctx.food('stack.remove', input))
  }),
  // Supplements taken.
  intakes: router({
    // GET /intakes
    list: food
      .meta({ description: 'What was taken in a range, newest first.' })
      .input(daysInput)
      .query(({ ctx, input }) => ctx.food('intakes.list', input)),
    // POST /intakes
    take: food
      .meta({ description: 'Logs a supplement as taken. A dose of the schedule is taken once.' })
      .input(takeIntakeInput)
      .mutation(({ ctx, input }) => ctx.food('intakes.take', input)),
    // DELETE /intakes/{id}
    remove: food
      .meta({ description: 'Deletes an intake.' })
      .input(intakeIdInput)
      .mutation(({ ctx, input }) => ctx.food('intakes.remove', input))
  })
})
