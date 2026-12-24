/* Nutrition's operations, as types: what each one takes (its schema, once parsed) and what it
   answers. src/packages/food/ops.ts implements them and is checked against this; the API's nutrition.ts
   calls them in the built bundle; its trpc/food/router.ts makes the `food.*` procedures of them.

   The answers are types.ts, which describe the fields the
   app reads; the server may send more. Types only: nothing here is in the running server. */
import type { z } from 'zod'
import type {
  BarcodeLookup,
  CheckInRow,
  CheckInState,
  FoodWeight,
  Companion,
  Compound,
  DayTargets,
  DescribedLine,
  DiaryDay,
  DiaryEntry,
  DsldHit,
  Food,
  FoodCategory,
  FoodDetails,
  FoodUser,
  HistoryDay,
  Intake,
  MealGap,
  FoodNames,
  FoodVolumeWeight,
  MyServing,
  NutrientMap,
  NutrientReport,
  NutrientSources,
  PantryItem,
  RecentRecipe,
  Recipe,
  RecipeDraft,
  SavedMeal,
  ShoppingItem,
  StackItem,
  Supplement,
  TargetsInfo,
  WrittenFood,
  WrittenRecipe
} from './types.ts'
import type * as schemas from './schemas.ts'

type Parsed<K extends keyof typeof schemas> = (typeof schemas)[K] extends z.ZodType
  ? z.output<(typeof schemas)[K]>
  : never
interface Op<In, Out> {
  in: In
  out: Out
}
interface Ok {
  ok: boolean
}

/** A row of the stack as a change to it answers: without its product and the day's doses. */
export type StackRow = Omit<StackItem, 'supplement' | 'today'>

/** A day of the history: the app reads HistoryDay of it, a token (trpc/token-food.ts) the rest too. */
export interface HistoryRow extends HistoryDay {
  /** Of the supplements that count toward the totals. */
  supplements: NutrientMap
  /** Nutrients whose total is a lower bound: some of the day's foods do not state them. */
  partial: string[]
  water: number
}

export interface FoodOps {
  'me.get': Op<undefined, { user: FoodUser }>
  'me.update': Op<Parsed<'updateMeInput'>, { user: FoodUser }>
  'targets.get': Op<Parsed<'dayInput'>, TargetsInfo>
  'targets.set': Op<Parsed<'targetsSchema'>, { target: { effectiveFrom: string; targets: DayTargets } }>
  'checkIn.get': Op<Parsed<'dayInput'>, CheckInState>
  /** What was eaten next to what the weight and the scale's body fat did, and whether they agree. */
  'checkIn.foodWeight': Op<Parsed<'foodWeightInput'>, FoodWeight>
  'checkIn.decide': Op<Parsed<'decideInput'>, { checkIn: CheckInRow }>

  'diary.day': Op<Parsed<'dayInput'>, DiaryDay>
  'diary.companions': Op<Parsed<'dayInput'>, { meals: Record<string, Companion[]> }>
  /** `days`: the meals with something in them, per day that has any; `first`: the first day ever logged. */
  'diary.logged': Op<Parsed<'rangeSchema'>, { first: string | null; days: Record<string, string[]> }>
  /** The main meals with nothing in them, on days with something logged, that the person has not explained. */
  'diary.gaps': Op<Parsed<'rangeSchema'>, { items: MealGap[] }>
  'diary.answerGap': Op<Parsed<'answerGapInput'>, Ok>
  'diary.shopping': Op<Parsed<'daysInput'>, { from: string; to: string; items: ShoppingItem[] }>
  'diary.add': Op<Parsed<'addEntryInput'>, { entry: DiaryEntry }>
  'diary.update': Op<Parsed<'updateEntryInput'>, { entry: DiaryEntry }>
  /** Several things at once, all or nothing; with `dryRun`, what it would log. */
  'diary.logMeal': Op<Parsed<'logMealInput'>, { entries: DiaryEntry[]; digest: string }>
  'diary.remove': Op<Parsed<'entryIdInput'>, Ok & { entry: DiaryEntry }>
  'diary.duplicate': Op<Parsed<'duplicateEntryInput'>, { entry: DiaryEntry }>
  'diary.copy': Op<Parsed<'copyInput'>, { entries: DiaryEntry[] }>

  'savedMeals.list': Op<undefined, { items: SavedMeal[] }>
  'savedMeals.create': Op<Parsed<'createSavedMealInput'>, { meal: Omit<SavedMeal, 'totals'> }>
  'savedMeals.update': Op<Parsed<'updateSavedMealInput'>, { meal: Omit<SavedMeal, 'totals'> }>
  'savedMeals.duplicate': Op<Parsed<'duplicateSavedMealInput'>, { meal: Omit<SavedMeal, 'totals'> }>
  'savedMeals.remove': Op<Parsed<'savedMealIdInput'>, Ok>
  'savedMeals.log': Op<Parsed<'logSavedMealInput'>, { entries: DiaryEntry[] }>

  'foods.search': Op<Parsed<'searchFoodsInput'>, { items: Food[]; hasMore: boolean; page: number }>
  'foods.recent': Op<undefined, { items: Food[]; recipes?: RecentRecipe[] }>
  'foods.frequent': Op<Parsed<'frequentFoodsInput'>, { items: Food[] }>
  'foods.recentSearches': Op<undefined, { items: string[] }>
  'foods.categories': Op<undefined, { items: FoodCategory[] }>
  'foods.get': Op<Parsed<'foodIdInput'>, { food: Food }>
  'foods.create': Op<Parsed<'contributionSchema'>, { food: Food }>
  'foods.update': Op<Parsed<'updateFoodInput'>, { food: Food }>
  'foods.remove': Op<Parsed<'foodIdInput'>, Ok>
  /** only a token's: shown first, then saved as it was shown */
  'foods.write': Op<Parsed<'writeFoodInput'>, WrittenFood>
  'foods.duplicates': Op<Parsed<'foodIdInput'>, { candidates: Food[] }>
  'foods.markDuplicate': Op<Parsed<'markDuplicateInput'>, { food: Food }>
  'foods.external': Op<Parsed<'externalSearchInput'>, { items: Food[] }>
  'foods.describe': Op<Parsed<'describeInput'>, { items: DescribedLine[] }>
  'foods.barcode': Op<Parsed<'barcodeInput'>, BarcodeLookup>
  'foods.details': Op<Parsed<'foodIdInput'>, FoodDetails>
  'foods.note': Op<Parsed<'foodNoteInput'>, FoodDetails>
  'foods.addPicture': Op<Parsed<'addPictureInput'>, FoodDetails>
  'foods.removePicture': Op<Parsed<'removePictureInput'>, FoodDetails>
  'foods.sources': Op<undefined, { sources: { id: string; name: string; live: boolean }[] }>

  'favourites.list': Op<undefined, { items: Food[] }>
  'favourites.set': Op<Parsed<'setFavouriteInput'>, { favourite: boolean }>
  /** What the person has at home, newest first, then what is used up. */
  'pantry.list': Op<undefined, { items: PantryItem[] }>
  /**
   * `was`: how the pantry had it before. At home, it stays there once; used up, it is back. No food: a
   * barcode nobody knows yet, kept as it is.
   */
  'pantry.put': Op<
    Parsed<'putPantryInput'>,
    { was: 'new' | 'home' | 'usedUp'; barcode: string | null; food: Food | null }
  >
  'pantry.take': Op<Parsed<'takePantryInput'>, Ok>
  'servings.list': Op<undefined, { items: MyServing[] }>
  'servings.add': Op<Parsed<'userServingSchema'>, { serving: MyServing }>
  'servings.remove': Op<Parsed<'servingIdInput'>, Ok>
  /** What volumes of foods weigh, as the person said. It goes before the catalogue's density wherever they log. */
  'volumeWeights.list': Op<undefined, { items: FoodVolumeWeight[] }>
  /** `density`: grams per ml by it; null once it is forgotten. */
  'volumeWeights.set': Op<Parsed<'volumeWeightInput'>, { density: number | null }>

  /** What this person calls foods besides their real names: search finds a food by them, for them alone. */
  'foodNames.list': Op<undefined, { items: FoodNames[] }>
  'foodNames.set': Op<Parsed<'foodNamesInput'>, { names: string[] }>

  'recipes.list': Op<undefined, { items: Recipe[] }>
  'recipes.get': Op<Parsed<'recipeIdInput'>, { recipe: Recipe }>
  'recipes.create': Op<Parsed<'createRecipeInput'>, { recipe: Recipe }>
  'recipes.update': Op<Parsed<'updateRecipeInput'>, { recipe: Recipe }>
  /** Only a token's (trpc/token-food.ts): a preview, then the save of it. */
  'recipes.write': Op<Parsed<'writeRecipeInput'>, WrittenRecipe>
  'recipes.remove': Op<Parsed<'recipeIdInput'>, Ok>
  'recipes.import': Op<Parsed<'importRecipeSchema'>, RecipeDraft>

  'analytics.nutrients': Op<Parsed<'rangeSchema'>, NutrientReport>
  'analytics.sources': Op<Parsed<'nutrientSourcesInput'>, NutrientSources>
  'analytics.history': Op<Parsed<'rangeSchema'>, { days: HistoryRow[] }>

  'supplements.search': Op<Parsed<'searchSupplementsInput'>, { items: Supplement[]; hasMore: boolean }>
  'supplements.get': Op<Parsed<'supplementIdInput'>, { supplement: Supplement }>
  'supplements.create': Op<Parsed<'userSupplementSchema'>, { supplement: Supplement }>
  'supplements.update': Op<Parsed<'updateSupplementInput'>, { supplement: Supplement }>
  'supplements.remove': Op<Parsed<'supplementIdInput'>, Ok>
  'supplements.compounds': Op<undefined, { items: Compound[] }>
  'supplements.searchDsld': Op<Parsed<'searchDsldInput'>, { items: DsldHit[] }>
  'supplements.importDsld': Op<Parsed<'importDsldInput'>, { supplement: Supplement }>

  'stack.list': Op<Parsed<'dayInput'>, { items: StackItem[] }>
  'stack.add': Op<Parsed<'stackSchema'>, { item: StackRow }>
  'stack.update': Op<Parsed<'updateStackInput'>, { item: StackRow }>
  'stack.remove': Op<Parsed<'stackIdInput'>, Ok>
  'intakes.list': Op<Parsed<'daysInput'>, { items: Intake[] }>
  'intakes.take': Op<Parsed<'takeIntakeInput'>, { intake: Intake }>
  'intakes.remove': Op<Parsed<'intakeIdInput'>, Ok>
}

export type FoodOp = keyof FoodOps
/** Runs one operation for the owner. */
export type CallFood = <K extends FoodOp>(
  op: K,
  ...input: FoodOps[K]['in'] extends undefined ? [] : [FoodOps[K]['in']]
) => Promise<FoodOps[K]['out']>
