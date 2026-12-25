// The food diary's data as nutrition's operations answer it (`trpc.food.*`, src/packages/food/ops.ts). Only the fields the app reads are described; the server sends more.

/** A calendar day, YYYY-MM-DD. */
type ISODate = string

/** Nutrient amounts by code ('energy' in kcal, 'protein' in g, ...). A code that is missing is unknown, not zero. */
export type NutrientMap = Partial<Record<string, number>>
/** Why a value is not plain: 'partial' (some items did not know it), 'estimated', ... */
export type NutrientFlags = Partial<Record<string, string>>

/** A portion a food states: 30 g, 250 ml, or one label serving. */
export interface Serving {
  id: string
  label: string
  quantity: number
  unit: 'g' | 'ml' | 'serving'
}

/** What an amount is worked out from: nutrients per 100 g, per 100 ml or per 1 serving. */
export interface NutritionBasis {
  basisUnit: 'g' | 'ml' | 'serving'
  nutrients: NutrientMap
  /** g per ml, when known */
  density?: number | null
  servings?: Serving[]
  defaultServingId?: string | null
  packageQuantity?: { quantity: number; unit: 'g' | 'ml' } | null
}

/** A food of the catalogue (search, recent). */
export interface Food {
  id: string
  name: string
  brand: string | null
  source: string
  basisUnit: 'g' | 'ml' | 'serving'
  nutrients: NutrientMap
  nutrientFlags?: NutrientFlags
  density: number | null
  servings: Serving[]
  defaultServingId: string | null
  packageQuantity: number | null
  packageUnit: 'g' | 'ml' | null
  /** the ingredients as the pack lists them, where known */
  ingredientsText?: string | null
  /** recent foods: when it was last logged or put in a recipe. Not sent any more, kept for older apps */
  usedAt?: number
  /** recent and frequent foods, and those a search found: the portion logged last time; none for one only ever put in a recipe */
  last?: { amount: number; unit: string; mealSlot?: string } | null
  /** foods a search found: this person's own name for it that the search says, if any */
  called?: string | null
  /** frequent foods: how often it was logged lately */
  times?: number
  /** recent and frequent foods: how often it was logged in each meal (by id) in the last 90 days */
  meals?: Record<string, number>
  /** a catalogue group ("Dairy and Egg Products"), or one a person gave their own food */
  category?: string | null
  barcode?: string | null
  /** the food this one is a copy of: it then stays out of search and lists */
  duplicateOf?: string | null
  /** the catalogue food this one of your own corrects, and stands in for */
  copyOf?: string | null
  /** who added it: your own foods carry your id, the catalogue's none */
  createdBy?: string | null
  /** Open Food Facts' Nutri-Score (a to e) and NOVA group (1 to 4), when it has them */
  scores?: { nutriscore?: string; nova?: number }
  license?: string | null
  attribution?: string | null
}

/** GET /barcode/:code: the catalogue (or a provider, which stores it there) knew the code, or not. */
export type BarcodeLookup =
  | { status: 'found'; origin: 'local' | 'provider'; provider: string | null; food: Food }
  /** `providerErrors`: nobody could be asked, so it may exist. `busy`: because of too many lookups in the last minute. */
  | { status: 'not_found'; barcode: string; providerErrors: string[]; busy?: true }
  | { status: 'invalid' }

/** A catalogue group and how many foods are in it (GET /foods/categories). */
export interface FoodCategory {
  name: string
  count: number
}

/** A food of your own as the server takes it (POST and PUT /foods): values per 100 g or 100 ml. */
export interface OwnFoodBody {
  name: string
  brand: string | null
  category: string | null
  barcode: string | null
  basisUnit: 'g' | 'ml'
  nutrients: Record<string, number>
  servings: { label: string; quantity: number; unit: 'g' | 'ml' }[]
  packageQuantity: number | null
  ingredientsText?: string | null
  density?: number | null
  /** the catalogue food it corrects */
  copyOf?: string
}

/** One file of a picture, kept with the other media (GET /api/media/{hash}). */
export interface PictureFile {
  hash: string
  mime: string
  size: number
  width: number
  height: number
}
/** A person's own picture of a food. `poster`: the small one. */
export interface FoodPicture extends PictureFile {
  poster: PictureFile | null
}
/** What a person keeps about a food beside its numbers (foods.details). */
export interface FoodDetails {
  note: string | null
  /** the first one taken first */
  pictures: FoodPicture[]
}

/** A portion of a food this person named themselves ("my scoop": 32 g). Its id starts with "u-". */
export interface MyServing extends Serving {
  foodId: string
}

/** What a volume of a food weighs, as this person said it: 0.5 cup is 87 g. */
export interface FoodVolumeWeight {
  foodId: string
  amount: number
  unit: 'ml' | 'cl' | 'dl' | 'l' | 'fl_oz' | 'cup' | 'tbsp' | 'tsp'
  grams: number
}

/** What this person calls a food besides its real name, which `name` is. */
export interface FoodNames {
  foodId: string
  names: string[]
  name: string
  brand: string | null
}
/** Another food this person calls the same. */
export interface SameName {
  id: string
  name: string
  brand: string | null
  called: string
}

/** What does not add up in a food's values. They are kept: a label can be odd. */
export type FoodCheck =
  /** the energy is not what the fat, carbohydrate and protein come to */
  | 'energy_inconsistent'
  /** that, and it would be if it were kJ */
  | 'energy_looks_like_kj'
  /** over 900 kcal in 100 g or ml, or over 100 g of fat, carbohydrate or protein: kept in a food that had it, or in 100 ml */
  | 'implausible'
  /** more saturated than fat, or more sugars and fibre than carbohydrate */
  | 'parts_over'

/** What writing a food, a portion of it, its weight or its names answers, saved or not (foods.write). */
export interface WrittenFood {
  food: Food
  /** the food before the change; null for a new one */
  before: Food | null
  checks: FoodCheck[]
  /** foods that look like the new one */
  alike: Food[]
  portion: { now: Serving; before: Serving | null; nutrients: NutrientMap } | null
  /** g per ml by the person's answer, and what it was before; and what is in the volume they weighed */
  volume: { density: number; before: number | null; nutrients: NutrientMap } | null
  /** this person's own names for it, and other foods they call the same */
  names: { before: string[]; after: string[]; same: SameName[] } | null
  /** this person's recipes (a serving) and saved meals (whole) with the food, before and after; a `partial` flag is a lower bound */
  used: {
    kind: 'recipe' | 'savedMeal'
    id: string
    name: string
    before: { nutrients: NutrientMap; flags: NutrientFlags }
    after: { nutrients: NutrientMap; flags: NutrientFlags }
  }[]
  /** for the save */
  digest: string
}

/** Something at home, or used up (pantry.list). Without a food it is a scanned barcode nobody knows yet. */
export interface PantryItem {
  id: string
  barcode: string | null
  /** when it was put away */
  addedAt: string
  /** null while it is at home */
  usedUpAt: string | null
  food: Food | null
}

/** A line of "describe your meal" and the food the catalogue matched it to (POST /foods/describe). */
export interface DescribedLine {
  line: string
  query: string
  food: Food | null
  /** the amount read from the line, in `unit`; null when the line gave none, or none the food can be measured in */
  amount: number | null
  unit: string
  /** this person's own name it was found by, and what else they call so */
  called?: string
  sameName?: SameName[]
}

/** "Usually with": a food that tends to come with one already in the meal (GET /diary/companions). */
export interface Companion {
  foodId: string
  name: string
  /** the portion it usually comes in */
  amount: number
  unit: string
  energy: number | null
  /** the food in the meal it goes with */
  with: string
}

/** A group of foods logged at once (GET /saved-meals). */
export interface SavedMeal {
  id: string
  name: string
  items: { name: string; foodId: string | null; amount: number; unit: string; snapshot: EntrySnapshot }[]
  totals: NutrientTotals
}

/** An online source the server can search on request: Open Food Facts or USDA. */
export type ExternalProvider = 'off' | 'usda'
/** The food data an entry was logged with: it keeps it, whatever happens to the food later. */
export interface EntrySnapshot {
  /** the food it was made from, also once that is deleted; not from an older server */
  foodId?: string | null
  source: string
  license?: string | null
  attribution?: string | null
  basisUnit: 'g' | 'ml' | 'serving'
  nutrients: NutrientMap
  density?: number | null
  servings?: Serving[]
  defaultServingId?: string | null
  packageQuantity?: { quantity: number; unit: 'g' | 'ml' } | null
  /** what went into a recipe this time, when it was not as the recipe says */
  made?: MadeRecipe
}

/** The ingredients of one logged recipe that was made differently. */
export interface MadeRecipe {
  servings: number
  cookedWeightG: number | null
  ingredients: {
    foodId: string | null
    amount: number
    unit: string
    name: string
    brand: string | null
    snapshot: EntrySnapshot
  }[]
}

/** One logged food. */
export interface DiaryEntry {
  id: string
  date: ISODate
  mealSlot: string
  position: number
  foodId: string | null
  recipeId: string | null
  name: string
  brand: string | null
  amount: number
  unit: string
  equivalentQuantity: number | null
  equivalentUnit: string | null
  nutrients: NutrientMap
  nutrientFlags: NutrientFlags
  snapshot: EntrySnapshot
  /** the saved meal it was logged from, if any (the meal plan ticks it off with this) */
  savedMealId?: string | null
  /** the amount or the numbers are a guess; an entry still waiting to be sent has none */
  estimated?: boolean
}

/** A sum over entries: unknown stays unknown, and a value some entries lacked is flagged 'partial'. */
export interface NutrientTotals {
  totals: NutrientMap
  flags: NutrientFlags
  missing: Partial<Record<string, number>>
  count: number
}

export interface DiaryMeal {
  id: string
  name: string
  /** whether it counts as a protein meal, when chosen (core/food-prefs.ts isProteinMeal) */
  proteinMeal?: boolean
  entries: DiaryEntry[]
  subtotal: NutrientTotals
}

/** One day of the diary (GET /diary/:date). */
export interface DiaryDay {
  date: ISODate
  meals: DiaryMeal[]
  drinks: { entries: (DiaryEntry & { ml: number })[]; ml: number; mealMl: number; subtotal: NutrientTotals }
  totals: { food: NutrientTotals; supplements: NutrientTotals; combined: NutrientTotals }
  note: string | null
}

// --- Supplements (src/packages/food/modules/supplements) -------------------------------------

/** One line of a supplement's label. A compound weight is not the nutrient: `elementalAmount` is set only when declared or exactly calculated. */
export interface SupplementIngredient {
  name: string
  amount: number | null
  unit: string | null
  /** the chemical form, as the label names it */
  form: string | null
  amountBasis: 'nutrient' | 'compound' | 'ingredient'
  nutrientCode: string | null
  elementalAmount: number | null
  elementalSource: 'declared' | 'calculated' | null
}

export type SupplementCategory =
  'creatine' | 'protein' | 'preworkout' | 'electrolyte' | 'vitamin' | 'mineral' | 'multivitamin' | 'omega3' | 'other'
export type SupplementForm = 'powder' | 'capsule' | 'tablet' | 'softgel' | 'liquid' | 'gummy' | 'other'

/** A product: from the NIH label database (DSLD) or entered by this person from its label. */
export interface Supplement {
  id: string
  /** set on a product of your own */
  ownerId: string | null
  source: 'dsld' | 'user' | 'off'
  brand: string | null
  name: string
  category: SupplementCategory
  form: SupplementForm
  servingQuantity: number
  servingUnit: string
  servingWeightG: number | null
  barcode: string | null
  license: string
  attribution: string
  sourceUrl: string | null
  ingredients: SupplementIngredient[]
}

/** When a supplement is taken: times of day (HH:MM), weekdays (0 = Sunday; none = every day) and servings per dose. */
export interface StackSchedule {
  times: string[]
  days: number[]
  servings: number
}

/** A supplement in the stack, with the doses due on the day asked for (GET /stack?date=). */
export interface StackItem {
  id: string
  supplementId: string
  schedule: StackSchedule | null
  /** the snooze lengths its reminder offers, in minutes: empty for none, null for the usual ones (core/food-reminders.ts snoozeLengths) */
  snooze: number[] | null
  favourite: boolean
  countsTowardTotals: boolean
  active: boolean
  /** the day it was added: nothing is due before it */
  addedOn?: ISODate
  supplement: Supplement
  /** `intakeId`: what was taken for a dose; its scheduledTime is another one when the dose's time changed since */
  today: { doses: { time: string; servings: number; taken: boolean; intakeId?: string }[]; intakeCount: number }
}

/** A supplement taken: it keeps the label it was taken with. */
export interface Intake {
  id: string
  supplementId: string | null
  date: ISODate
  takenAt: string
  scheduledTime: string | null
  servings: number
  countsTowardTotals: boolean
  snapshot: { name: string; brand: string | null; servingQuantity: number; servingUnit: string }
  /** what these servings add to the day, by nutrient code; empty when the label has nothing that counts */
  nutrients?: NutrientMap
}

/** A chemical form the server can turn into an elemental amount (GET /supplements/compounds). */
export interface Compound {
  id: string
  name: string
  formula: string
  nutrient: string
  fraction: number
}

/** A label found in the NIH database, not imported yet. */
export interface DsldHit {
  id: string
  brand: string
  name: string
  offMarket: boolean
}

/** A product of your own as the server takes it (POST /supplements, PUT /supplements/:id). */
export interface SupplementBody {
  brand: string | null
  name: string
  category: SupplementCategory
  form: SupplementForm
  servingQuantity: number
  servingUnit: string
  servingWeightG: number | null
  barcode: string | null
  ingredients: {
    name: string
    amount: number | null
    unit: string | null
    amountBasis: SupplementIngredient['amountBasis']
    nutrientCode: string | null
    compoundId: string | null
  }[]
}

/** The day's targets (GET /me/targets): null until they are set. */
export interface DayTargets {
  energy?: number
  protein?: number
  carbohydrate?: number
  fat?: number
  fibre?: number
  sugars?: number
  sodium?: number
  water?: number
}

/** GET /me/targets: the day's targets (a training or rest day included), the ones set, and each change. */
export interface TargetsInfo {
  current: DayTargets | null
  base: DayTargets | null
  /** whether the day counts as a training day (null: training-day targets are off) and what that adds */
  day: { training: boolean | null; delta: number }
  history: { effectiveFrom: ISODate; targets: DayTargets }[]
}

export type Goal = 'lose' | 'maintain' | 'gain' | 'recomp'
export type Pace = 'easy' | 'normal' | 'fast'
export type Sex = 'male' | 'female' | 'other'
export type Everyday = 'sitting' | 'mixed' | 'active'

/** The answers of the first targets screen (nutrition's setup survey), kept for the check-in's first guess. */
export interface FoodProfile {
  goal: Goal
  pace?: Pace
  sex: Sex
  /** with sex 'other': calculate like this body; absent = the average of both */
  calcAs?: 'male' | 'female'
  birthYear: number
  heightCm: number
  everyday: Everyday
  trainingDays: number
  /** resting energy someone had measured, kcal; used instead of the formula */
  restingKcal?: number
}

/** Training days and rest days (nutrition's lib/dayTargets.ts). */
export interface DayTargetsConf {
  enabled: boolean
  /** which days count as training: the gym's workouts and plan, fixed weekdays, or your own week */
  source: 'gym' | 'opengym' | 'weekdays' | 'custom'
  /** 0 = Sunday .. 6 = Saturday */
  weekdays: number[]
  /** kcal more on a training day */
  extraKcal: number
  /** your own week: kcal more or less than the base target per weekday, index 0 = Sunday */
  perDay?: number[]
}

export interface CheckInSettings {
  kgPerWeek?: number
  /** pace in % of body weight a week (negative = lose); wins over kgPerWeek */
  pctPerWeek?: number
  paused?: boolean
  /** false = no soft landing before the goal weight */
  taper?: boolean
}

/** The settings of nutrition's user that the targets and the check-in read and write (PATCH /me). */
export interface FoodSettings {
  profile?: FoodProfile
  checkIn?: CheckInSettings
  macroPerKg?: { protein?: number; fat?: number } | null
  dayTargets?: DayTargetsConf
  /** your own reference for a vitamin or mineral (from a doctor or a dietitian), by nutrient code */
  nutrientRefs?: Partial<Record<string, number>>
  /** saved meals on certain weekdays, waiting in their meal until eaten (lib/food-plan.ts) */
  mealPlan?: MealPlanItem[]
  /** the day's meals, in order (one to ten); the built-in ones carry their English names */
  mealSlots?: {
    id: string
    name: string /** absent = not chosen (core/food-prefs.ts isProteinMeal) */
    proteinMeal?: boolean
  }[]
  /** what an older app saved; nothing reads it, a food day starts at midnight */
  dayStartHour?: number
}

export interface FoodUser {
  id: string
  energyUnit?: 'kcal' | 'kj'
  unitSystem?: 'metric' | 'imperial'
  settings: FoodSettings
}

export interface Macros {
  energy?: number
  protein?: number
  carbohydrate?: number
  fat?: number
}

export interface CheckInRow {
  id: string
  date: ISODate
  tdee: number
  status: 'accepted' | 'edited' | 'skipped'
  applied: Macros | null
  previous: Macros
}

/** A main meal with nothing logged in it, on a day that has something. */
export interface MealGap {
  date: ISODate
  mealSlot: string
  /** the meal's name in the settings */
  name: string
}

export interface LiftTrend {
  id: string
  /** a short name nutrition knows ('bench'), or null for an own exercise */
  key: string | null
  name: string | null
  before: number
  now: number
  pct: number
}

/** GET /checkin: the expenditure estimate, this week's proposal and the check-ins before. */
export interface CheckInState {
  today: ISODate
  ready: boolean
  due: boolean
  paused: boolean
  goalKg: number | null
  training: {
    sessions: number
    kcal: number
    trends: LiftTrend[]
    verdict: 'slipping' | 'holding' | 'climbing' | null
  } | null
  estimate: {
    tdee: number
    prior: number
    confidence: number
    basis: {
      days: number
      completeDays: number
      weighIns: number
      meanIntake: number | null
      trendChangeKg: number | null
      observed?: number
    } | null
    points: { date: ISODate; tdee: number; trendKg: number | null }[]
  }
  trendKg: number | null
  pace: { kgPerWeek: number; reached: boolean; pctPerWeek?: number; taper?: number; fullKgPerWeek?: number }
  current: Macros
  proposal: { energy: number; protein: number; carbohydrate: number; fat: number; raw: number; steady: boolean } | null
  /** `days`: how many more of logging everything and weighing in, when that can be told */
  missing: { completeDays: number; weighIns: number; days?: number } | null
  last: CheckInRow | null
  history: CheckInRow[]
}

// ----------------------------------------------------------- food and weight --

/** A week of food next to the weight (docs/design/FOOD_AND_WEIGHT.md). */
export interface PairWeek {
  /** the Monday */
  from: ISODate
  /** the Sunday, or yesterday in the week still running */
  to: ISODate
  /** false for the week still running */
  done: boolean
  fullDays: number
  weighIns: number
  /** average kcal of the fully logged days */
  eaten: number | null
  /** share of those kcal that was guessed */
  estimated: number
  /** the burn as it stood before the week, null while it is still mostly the first guess */
  burn: number | null
  /** kg the food should have moved the weight by */
  expectedKg: number | null
  /** kg the trend weight moved by */
  changeKg: number | null
  /** trend weight at the end of the week */
  trendKg: number | null
  /** body fat trend at the end of the week, % */
  fatPct: number | null
  /** enough days and weigh-ins to say something */
  counts: boolean
  /** the first weeks after eating clearly more or less: mostly water */
  settling: boolean
}

/** Whether the food and the scale agree over the last four finished weeks. */
export interface Verdict {
  kind: 'agree' | 'roughly' | 'apart'
  /** the weeks it went by */
  from: ISODate
  to: ISODate
  weeks: number
  eaten: number
  burn: number
  /** kg a week */
  expectedKg: number
  changeKg: number
  /** kcal a day the two differ by: above 0 when the scale says more was eaten (or less burned) than the log does */
  gapKcal: number
}

/** Where the scale's body fat is going. */
export interface FatTrend {
  direction: 'down' | 'steady' | 'up'
  /** the trend now and the change over the last 28 days, in % points */
  nowPct: number
  changePct: number
  /** about this much fat and lean mass now, and the change of each, kg */
  fatKg: number | null
  leanKg: number | null
  fatChangeKg: number | null
  leanChangeKg: number | null
}

/**
 * Why there is no verdict yet: the burn is not known well enough before the weeks it would compare
 * ('early'), too many of those weeks lack full days or weigh-ins ('gaps'), or eating changed a lot and
 * the water has to settle ('settling'). `weeks`: about how many to go, when that can be told.
 */
export interface FoodWeightWait {
  reason: 'early' | 'gaps' | 'settling'
  weeks: number | null
}
/** A day as the screen about food and weight draws it. */
export interface FoodWeightDay {
  date: ISODate
  /** what the scale said, kg and % */
  weightKg: number | null
  fatPct: number | null
  /** the trends through them */
  trendKg: number | null
  fatTrendPct: number | null
  /** kcal logged, null on a day with nothing */
  kcal: number | null
  /** logged in full: the only days the averages use */
  full: boolean
  /** main meals with nothing in them that nobody explained, by name */
  open: string[]
  /** what the person burns, as known that day; null while it is mostly a guess */
  burn: number | null
}
/** Food next to weight: the check-in's burn and trend, week by week. */
export interface FoodWeight {
  today: ISODate
  /** the burn is sure enough to show */
  ready: boolean
  /** what the person burns now, the same number as the check-in's */
  burn: number
  trendKg: number | null
  /** how many more days of logging and weighing in until the burn is known, when that can be told */
  missing: CheckInState['missing']
  /** the first day with a weigh-in or a full day of food, null before there is any */
  first: ISODate | null
  /** from `from` on, oldest first, up to yesterday */
  days: FoodWeightDay[]
  weeks: PairWeek[]
  verdict: Verdict | null
  /** set when there is a burn and no verdict */
  wait: FoodWeightWait | null
  fat: FatTrend | null
}

/** A new entry (POST /diary/entries). */
export interface QuickEntryBody {
  name: string
  nutrients: NutrientMap
  /** what the whole portion weighs, if known */
  weightG?: number
}
export interface NewEntry {
  date: ISODate
  mealSlot: string
  amount: number
  unit: string
  sourceKind: 'search' | 'recent' | 'favourite' | 'custom' | 'copy' | 'recipe' | 'barcode' | 'drink'
  foodId?: string
  recipeId?: string
  /** a quick entry: a name and the numbers for the whole portion (amount 1, unit 'serving') */
  custom?: QuickEntryBody
  /** numbers someone guessed or read off a menu, not weighed */
  estimated?: boolean
  /** a food that is not in the catalogue (an entry logged again from its own snapshot) */
  snapshot?: {
    name: string
    brand: string | null
    source: string
    sourceId?: string
    basisUnit: 'g' | 'ml' | 'serving'
    nutrients: NutrientMap
    servings: Serving[]
    defaultServingId: string | null
    density?: number | null
    license: string | null
    attribution: string | null
  }
}

/** A change to an entry (PATCH /diary/entries/:id). */
export interface EntryPatch {
  amount?: number
  unit?: string
  mealSlot?: string
  date?: ISODate
  /** a quick entry's new name and numbers; its amount starts over as that portion */
  custom?: QuickEntryBody
}

/** A recipe as the server sends it (GET /recipes, /recipes/:id): nutrition worked out from its ingredients. */
export interface Recipe {
  id: string
  name: string
  servings: number
  cookedWeightG: number | null
  notes: string | null
  ingredients: {
    id: string
    foodId: string | null
    amount: number
    unit: string
    name: string
    brand: string | null
    snapshot: EntrySnapshot & { flags?: NutrientFlags }
  }[]
  nutrition: {
    total: NutrientMap
    perServing: NutrientMap
    flags: NutrientFlags
    missing: Partial<Record<string, number>>
    rawWeightG: number | null
    weightG: number | null
  }
}

/** A recipe logged lately. Not sent any more ("Recent" has foods only), kept for older apps. */
export interface RecentRecipe {
  id: string
  usedAt: number
}

/** A recipe as the server takes it (POST /recipes, PUT /recipes/:id). */
export interface RecipeBody {
  name: string
  servings: number
  cookedWeightG: number | null
  notes?: string | null
  ingredients: { foodId: string; amount: number; unit: string }[]
}

/** One line of a recipe a token writes, as the server placed it. */
export interface RecipeLine {
  /** the words it was matched from; null for a food given by its id */
  text: string | null
  food: { id: string; name: string; brand: string | null; servings: Serving[] } | null
  /** null while it is not known, or the food cannot be measured that way */
  amount: number | null
  unit: string | null
  /** what that comes to, where it is known: a bare "serving" does not say how big one is */
  equivalent: { quantity: number; unit: 'g' | 'ml' } | null
  nutrients: NutrientMap
  /** why it is not in the recipe; null when it is */
  problem: string | null
  /** this person's own name it was found by, and what else they call so */
  called?: string
  sameName?: SameName[]
}

/** What writing a recipe answers, saved or not. */
export interface WrittenRecipe {
  lines: RecipeLine[]
  /** of the lines that have a place; null when none has */
  recipe: Recipe | null
  /** the recipe before the change; null for a new one */
  before: Recipe | null
  /** for the save; null while a line has no place */
  digest: string | null
}

/** A recipe page or a pasted list read into a draft (POST /recipes/import): nothing is saved. */
export interface RecipeDraft {
  name: string
  servings: number | null
  url: string | null
  ingredients: DescribedLine[]
}

// ------------------------------------------------------------ what the numbers say --

/** How an average compares with its reference (nutrition's lib/nutrients/dri.ts driStatus). */
export type NutrientStatus = 'low' | 'close' | 'good' | 'high' | 'unknown'

/** One vitamin or mineral of the report (GET /analytics/nutrients). */
export interface NutrientReportItem {
  code: string
  /** 'mg', 'µg' or 'g' */
  unit: string
  /** a day's average, food and supplements */
  avg: number
  avgFood: number
  avgSupp: number
  /** the reference in use: your own, else the standard one */
  reference: number
  /** the reference for your sex and age */
  standard: number
  own: boolean
  /** the upper limit, where one applies */
  ul: number | null
  /** a ceiling, not a goal (sodium, caffeine) */
  limit: boolean
  /** the average in % of the reference */
  pct: number
  /** the share of the energy eaten whose food states this nutrient, 0 to 1 */
  coverage: number
  status: NutrientStatus
  /** where most of it came from, with each one's share, 0 to 1 */
  /** `foodId`: the food of that name, when there is just one; not from an older server */
  sources: { name: string; foodId?: string | null; share: number }[]
}

export interface NutrientReport {
  from: ISODate
  to: ISODate
  /** the days in the range with something logged */
  days: number
  sex: Sex
  age: number
  items: NutrientReportItem[]
}

/** Where to get more of one nutrient (GET /analytics/sources). */
export interface NutrientSources {
  code: string
  unit: string
  reference: number
  /** foods you logged lately, by what your usual portion brings */
  mine: { name: string; foodId: string | null; perPortion: number; times: number }[]
  /** plain catalogue foods rich in it: `amount` per 100 g or ml, `energy` kcal per 100 g or ml */
  catalogue: { id: string; name: string; source: string; basisUnit: string; amount: number; energy: number }[]
}

/** A line of the meal plan: a saved meal in a meal on some weekdays (0 = Sunday). */
export interface MealPlanItem {
  /** short id of this line of the plan */
  id: string
  /** the saved meal */
  mealId: string
  /** the meal it goes into */
  slot: string
  days: number[]
  /** dates it was skipped on; the app drops those that have passed */
  skip?: string[]
}

/** A line of the shopping list (GET /diary/shopping): a food of the planned days, added up. */
export interface ShoppingItem {
  name: string
  foodId: string | null
  unit: 'g' | 'ml' | null
  /** g or ml in all; null for entries without a weight, which count `times` */
  quantity: number | null
  times: number
}

/** One day of GET /analytics/history, the part this week so far reads. */
export interface HistoryDay {
  date: ISODate
  logged: boolean
  incomplete: boolean
  food: NutrientMap
  targets: Partial<Record<string, number>> | null
}
