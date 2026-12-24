/* Food as tRPC procedures (`food.*`), the owner's only. Each runs one of nutrition's operations
   (ops.ts). The export is a REST route: it is a file.

   What would put a meal in a URL (`describe`), or stores all it finds (`external`), is a mutation.
   `barcode` and the NIH search are queries, so their answers can be kept, but they may go online and
   count against a limit, and a search with `remember` files its words: a client asks for these when
   the person does, and never refetches them by itself. */
import { router, sessionProcedure } from '../init.ts'
import {
  addPictureInput,
  foodNamesInput,
  foodNoteInput,
  removePictureInput,
  addEntryInput,
  answerGapInput,
  barcodeInput,
  contributionSchema,
  copyInput,
  createRecipeInput,
  dayInput,
  foodWeightInput,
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
  putPantryInput,
  rangeSchema,
  recipeIdInput,
  savedMealIdInput,
  createSavedMealInput,
  duplicateSavedMealInput,
  searchDsldInput,
  searchFoodsInput,
  searchSupplementsInput,
  servingIdInput,
  setFavouriteInput,
  stackIdInput,
  stackSchema,
  supplementIdInput,
  takeIntakeInput,
  takePantryInput,
  targetsSchema,
  updateEntryInput,
  updateSavedMealInput,
  updateFoodInput,
  updateMeInput,
  updateRecipeInput,
  updateStackInput,
  updateSupplementInput,
  userServingSchema,
  userSupplementSchema,
  volumeWeightInput
} from '@forklift/contract/food/schemas'

/** The signed-in owner, with nutrition's operations at hand: a 403 for anyone else, a 503 until it
 * is ready. */
const food = sessionProcedure.use(({ ctx, next }) => next({ ctx: { food: ctx.ops.food(ctx.user) } }))

export const foodRouter = router({
  // The food settings.
  me: router({
    get: food
      .meta({ description: 'The person’s food settings: units, meals, training days, the check-in, the plan.' })
      .query(({ ctx }) => ctx.food('me.get')),
    update: food
      .meta({ description: 'Changes units and settings. Each setting given replaces that one whole.' })
      .input(updateMeInput)
      .mutation(({ ctx, input }) => ctx.food('me.update', input))
  }),
  // Daily targets.
  targets: router({
    get: food
      .meta({
        description: 'The targets that hold on a day, the ones set, whether it is a training day, and every change.'
      })
      .input(dayInput)
      .query(({ ctx, input }) => ctx.food('targets.get', input)),
    set: food
      .meta({ description: 'Sets the daily targets from a day on.' })
      .input(targetsSchema)
      .mutation(({ ctx, input }) => ctx.food('targets.set', input))
  }),
  // The weekly check-in.
  checkIn: router({
    get: food
      .meta({ description: 'The estimate of what the person burns, this week’s proposal and the check-ins before.' })
      .input(dayInput)
      .query(({ ctx, input }) => ctx.food('checkIn.get', input)),
    foodWeight: food
      .meta({
        description: 'What was eaten next to what the weight and the scale’s body fat did, and whether the two agree.'
      })
      .input(foodWeightInput)
      .query(({ ctx, input }) => ctx.food('checkIn.foodWeight', input)),
    decide: food
      .meta({ description: 'Accepts, edits or skips this week’s proposal.' })
      .input(decideInput)
      .mutation(({ ctx, input }) => ctx.food('checkIn.decide', input))
  }),
  // The diary.
  diary: router({
    day: food
      .meta({ description: 'One day: its meals with their entries, drinks, supplements and totals.' })
      .input(dayInput)
      .query(({ ctx, input }) => ctx.food('diary.day', input)),
    companions: food
      .meta({ description: 'Per meal of a day, foods that usually come with what is already in it.' })
      .input(dayInput)
      .query(({ ctx, input }) => ctx.food('diary.companions', input)),
    logged: food
      .meta({ description: 'Per day of a range, which meals have something logged, and the first day ever logged.' })
      .input(rangeSchema)
      .query(({ ctx, input }) => ctx.food('diary.logged', input)),
    gaps: food
      .meta({ description: 'Main meals with nothing in them, on days that have something, not explained yet.' })
      .input(rangeSchema)
      .query(({ ctx, input }) => ctx.food('diary.gaps', input)),
    answerGap: food
      .meta({ description: 'Says whether a meal with nothing in it was skipped or is no longer known.' })
      .input(answerGapInput)
      .mutation(({ ctx, input }) => ctx.food('diary.answerGap', input)),
    shopping: food
      .meta({ description: 'Every food of the planned days in a range, added up by weight or volume.' })
      .input(daysInput)
      .query(({ ctx, input }) => ctx.food('diary.shopping', input)),
    add: food
      .meta({ description: 'Logs a food, a recipe or a quick entry.' })
      .input(addEntryInput)
      .mutation(({ ctx, input }) => ctx.food('diary.add', input)),
    update: food
      .meta({ description: 'Changes an entry’s amount or what went into it, or moves it to another meal or day.' })
      .input(updateEntryInput)
      .mutation(({ ctx, input }) => ctx.food('diary.update', input)),
    remove: food
      .meta({ description: 'Deletes an entry.' })
      .input(entryIdInput)
      .mutation(({ ctx, input }) => ctx.food('diary.remove', input)),
    duplicate: food
      .meta({ description: 'Logs an entry again, in its own meal or another.' })
      .input(duplicateEntryInput)
      .mutation(({ ctx, input }) => ctx.food('diary.duplicate', input)),
    copy: food
      .meta({ description: 'Copies a meal, or a whole day, to another day.' })
      .input(copyInput)
      .mutation(({ ctx, input }) => ctx.food('diary.copy', input))
  }),
  // Saved meals.
  savedMeals: router({
    list: food
      .meta({ description: 'The meals saved to log again, with their totals.' })
      .query(({ ctx }) => ctx.food('savedMeals.list')),
    create: food
      .meta({ description: 'Saves diary entries as a meal to log again.' })
      .input(createSavedMealInput)
      .mutation(({ ctx, input }) => ctx.food('savedMeals.create', input)),
    update: food
      .meta({ description: 'Changes a saved meal’s name and foods. Days it was logged on stay as they are.' })
      .input(updateSavedMealInput)
      .mutation(({ ctx, input }) => ctx.food('savedMeals.update', input)),
    duplicate: food
      .meta({ description: 'Saves the same foods again as another meal, to change from there.' })
      .input(duplicateSavedMealInput)
      .mutation(({ ctx, input }) => ctx.food('savedMeals.duplicate', input)),
    remove: food
      .meta({ description: 'Deletes a saved meal, and takes it out of the meal plan.' })
      .input(savedMealIdInput)
      .mutation(({ ctx, input }) => ctx.food('savedMeals.remove', input)),
    log: food
      .meta({ description: 'Logs every food of a saved meal into a meal of a day.' })
      .input(logSavedMealInput)
      .mutation(({ ctx, input }) => ctx.food('savedMeals.log', input))
  }),
  // The catalogue and your own foods.
  foods: router({
    search: food
      .meta({ description: 'Searches the food catalogue, a page at a time.' })
      .input(searchFoodsInput)
      .query(({ ctx, input }) => ctx.food('foods.search', input)),
    recent: food
      .meta({
        description: 'The foods logged or put in a recipe lately, newest first, each with the portion logged last.'
      })
      .query(({ ctx }) => ctx.food('foods.recent')),
    frequent: food
      .meta({ description: 'The foods logged most often in the last 90 days.' })
      .input(frequentFoodsInput)
      .query(({ ctx, input }) => ctx.food('foods.frequent', input)),
    recentSearches: food
      .meta({ description: 'The words searched lately, newest first.' })
      .query(({ ctx }) => ctx.food('foods.recentSearches')),
    categories: food
      .meta({ description: 'The catalogue’s groups and how many foods each has, largest first.' })
      .query(({ ctx }) => ctx.food('foods.categories')),
    get: food
      .meta({ description: 'One food.' })
      .input(foodIdInput)
      .query(({ ctx, input }) => ctx.food('foods.get', input)),
    create: food
      .meta({ description: 'Adds a food of one’s own.' })
      .input(contributionSchema)
      .mutation(({ ctx, input }) => ctx.food('foods.create', input)),
    update: food
      .meta({ description: 'Changes a food of one’s own. Days it was logged on keep their values.' })
      .input(updateFoodInput)
      .mutation(({ ctx, input }) => ctx.food('foods.update', input)),
    remove: food
      .meta({ description: 'Deletes a food of one’s own. Days it was logged on keep their values.' })
      .input(foodIdInput)
      .mutation(({ ctx, input }) => ctx.food('foods.remove', input)),
    duplicates: food
      .meta({ description: 'Foods that look like the same one.' })
      .input(foodIdInput)
      .query(({ ctx, input }) => ctx.food('foods.duplicates', input)),
    markDuplicate: food
      .meta({ description: 'Marks a food as a copy of another, or clears that.' })
      .input(markDuplicateInput)
      .mutation(({ ctx, input }) => ctx.food('foods.markDuplicate', input)),
    external: food
      .meta({ description: 'Searches Open Food Facts or USDA and keeps what it finds in the catalogue.' })
      .input(externalSearchInput)
      .mutation(({ ctx, input }) => ctx.food('foods.external', input)),
    describe: food
      .meta({ description: 'Reads a meal in words into foods and amounts. Nothing is logged.' })
      .input(describeInput)
      .mutation(({ ctx, input }) => ctx.food('foods.describe', input)),
    barcode: food
      .meta({
        description:
          'Looks a barcode up in the catalogue, then online. A miss and a code that is not one are answers, not errors.'
      })
      .input(barcodeInput)
      .query(({ ctx, input }) => ctx.food('foods.barcode', input)),
    sources: food
      .meta({ description: 'Where the food data comes from, and which sources are searched online.' })
      .query(({ ctx }) => ctx.food('foods.sources')),
    details: food
      .meta({ description: 'What the person keeps about a food beside its numbers: their note and their pictures.' })
      .input(foodIdInput)
      .query(({ ctx, input }) => ctx.food('foods.details', input)),
    note: food
      .meta({ description: 'Writes the note of a food, in place of the one before. An empty one deletes it.' })
      .input(foodNoteInput)
      .mutation(({ ctx, input }) => ctx.food('foods.note', input)),
    addPicture: food
      .meta({
        description:
          'Adds a picture to a food, once its file was sent to PUT /api/media/{hash}. Doing it twice changes nothing.'
      })
      .input(addPictureInput)
      .mutation(({ ctx, input }) => ctx.food('foods.addPicture', input)),
    removePicture: food
      .meta({ description: 'Takes a picture off a food.' })
      .input(removePictureInput)
      .mutation(({ ctx, input }) => ctx.food('foods.removePicture', input))
  }),
  // The pantry: what is at home.
  pantry: router({
    list: food
      .meta({
        description:
          'What the person has at home, newest first, then what is used up. Being in it does not count as eaten.'
      })
      .query(({ ctx }) => ctx.food('pantry.list')),
    put: food
      .meta({
        description:
          'Puts a food in the pantry, or whatever has a barcode, which may be looked up online. Doing it twice changes nothing.'
      })
      .input(putPantryInput)
      .mutation(({ ctx, input }) => ctx.food('pantry.put', input)),
    take: food
      .meta({ description: 'Marks something in the pantry as used up, or forgets it: it was put there by mistake.' })
      .input(takePantryInput)
      .mutation(({ ctx, input }) => ctx.food('pantry.take', input))
  }),
  // Favourites.
  favourites: router({
    list: food
      .meta({ description: 'The favourite foods, newest first.' })
      .query(({ ctx }) => ctx.food('favourites.list')),
    set: food
      .meta({ description: 'Makes a food a favourite, or stops.' })
      .input(setFavouriteInput)
      .mutation(({ ctx, input }) => ctx.food('favourites.set', input))
  }),
  // Portions of your own.
  servings: router({
    list: food
      .meta({ description: 'The portions this person named, for every food.' })
      .query(({ ctx }) => ctx.food('servings.list')),
    add: food
      .meta({ description: 'Names an amount of a food as a portion.' })
      .input(userServingSchema)
      .mutation(({ ctx, input }) => ctx.food('servings.add', input)),
    remove: food
      .meta({ description: 'Deletes a portion. Entries logged with it keep it.' })
      .input(servingIdInput)
      .mutation(({ ctx, input }) => ctx.food('servings.remove', input))
  }),
  // What a cup of a food weighs, in the person's own words.
  volumeWeights: router({
    list: food
      .meta({ description: 'What volumes of foods weigh, as this person said, for every food.' })
      .query(({ ctx }) => ctx.food('volumeWeights.list')),
    set: food
      .meta({
        description: 'Says what a volume of a food weighs, so g, ml and cups of it convert. Diary entries keep theirs.'
      })
      .input(volumeWeightInput)
      .mutation(({ ctx, input }) => ctx.food('volumeWeights.set', input))
  }),
  // What this person calls a food besides its real name, for them alone.
  foodNames: router({
    list: food
      .meta({ description: 'The names of this person’s own for foods, for every food that has one.' })
      .query(({ ctx }) => ctx.food('foodNames.list')),
    set: food
      .meta({ description: 'Gives a food names of the person’s own to find it by. It keeps its real name.' })
      .input(foodNamesInput)
      .mutation(({ ctx, input }) => ctx.food('foodNames.set', input))
  }),
  // Recipes.
  recipes: router({
    list: food
      .meta({ description: 'The recipes, last changed first, with their nutrition.' })
      .query(({ ctx }) => ctx.food('recipes.list')),
    get: food
      .meta({ description: 'One recipe, with its nutrition.' })
      .input(recipeIdInput)
      .query(({ ctx, input }) => ctx.food('recipes.get', input)),
    create: food
      .meta({ description: 'Saves a recipe, and can put it in the diary in place of the foods it was made from.' })
      .input(createRecipeInput)
      .mutation(({ ctx, input }) => ctx.food('recipes.create', input)),
    update: food
      .meta({ description: 'Changes a recipe. Days it was logged on keep their values.' })
      .input(updateRecipeInput)
      .mutation(({ ctx, input }) => ctx.food('recipes.update', input)),
    remove: food
      .meta({ description: 'Deletes a recipe. Days it was logged on keep their values.' })
      .input(recipeIdInput)
      .mutation(({ ctx, input }) => ctx.food('recipes.remove', input)),
    import: food
      .meta({ description: 'Reads a recipe page or a pasted list into a draft. Nothing is saved.' })
      .input(importRecipeSchema)
      .mutation(({ ctx, input }) => ctx.food('recipes.import', input))
  }),
  // What the numbers say.
  analytics: router({
    nutrients: food
      .meta({ description: 'Vitamins and minerals over a range: a day’s average against the reference.' })
      .input(rangeSchema)
      .query(({ ctx, input }) => ctx.food('analytics.nutrients', input)),
    sources: food
      .meta({ description: 'Where to get more of one nutrient: the usual portions first, then foods rich in it.' })
      .input(nutrientSourcesInput)
      .query(({ ctx, input }) => ctx.food('analytics.sources', input)),
    history: food
      .meta({ description: 'Each day of a range with what was eaten and its targets.' })
      .input(rangeSchema)
      .query(({ ctx, input }) => ctx.food('analytics.history', input))
  }),
  // Supplement products.
  supplements: router({
    search: food
      .meta({ description: 'Searches the supplement catalogue.' })
      .input(searchSupplementsInput)
      .query(({ ctx, input }) => ctx.food('supplements.search', input)),
    get: food
      .meta({ description: 'One supplement, with its label.' })
      .input(supplementIdInput)
      .query(({ ctx, input }) => ctx.food('supplements.get', input)),
    create: food
      .meta({ description: 'Adds a product from its label.' })
      .input(userSupplementSchema)
      .mutation(({ ctx, input }) => ctx.food('supplements.create', input)),
    update: food
      .meta({ description: 'Changes a product of one’s own.' })
      .input(updateSupplementInput)
      .mutation(({ ctx, input }) => ctx.food('supplements.update', input)),
    remove: food
      .meta({ description: 'Deletes a product of one’s own.' })
      .input(supplementIdInput)
      .mutation(({ ctx, input }) => ctx.food('supplements.remove', input)),
    compounds: food
      .meta({ description: 'The chemical forms that can be turned into elemental amounts.' })
      .query(({ ctx }) => ctx.food('supplements.compounds')),
    searchDsld: food
      .meta({ description: 'Searches the NIH supplement label database online.' })
      .input(searchDsldInput)
      .query(({ ctx, input }) => ctx.food('supplements.searchDsld', input)),
    importDsld: food
      .meta({ description: 'Copies one label of the NIH database into the catalogue.' })
      .input(importDsldInput)
      .mutation(({ ctx, input }) => ctx.food('supplements.importDsld', input))
  }),
  // The supplements taken regularly.
  stack: router({
    list: food
      .meta({ description: 'The stack, with the doses due on a day and which are taken.' })
      .input(dayInput)
      .query(({ ctx, input }) => ctx.food('stack.list', input)),
    add: food
      .meta({ description: 'Puts a product in the stack, or sets it again.' })
      .input(stackSchema)
      .mutation(({ ctx, input }) => ctx.food('stack.add', input)),
    update: food
      .meta({ description: 'Changes a product’s schedule, or pauses it.' })
      .input(updateStackInput)
      .mutation(({ ctx, input }) => ctx.food('stack.update', input)),
    remove: food
      .meta({ description: 'Takes a product out of the stack.' })
      .input(stackIdInput)
      .mutation(({ ctx, input }) => ctx.food('stack.remove', input))
  }),
  // Supplements taken.
  intakes: router({
    list: food
      .meta({ description: 'What was taken in a range, newest first.' })
      .input(daysInput)
      .query(({ ctx, input }) => ctx.food('intakes.list', input)),
    take: food
      .meta({ description: 'Logs a supplement as taken. A dose of the schedule is taken once.' })
      .input(takeIntakeInput)
      .mutation(({ ctx, input }) => ctx.food('intakes.take', input)),
    remove: food
      .meta({ description: 'Deletes an intake.' })
      .input(intakeIdInput)
      .mutation(({ ctx, input }) => ctx.food('intakes.remove', input))
  })
})
