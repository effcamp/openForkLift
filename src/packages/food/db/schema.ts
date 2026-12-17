// Database schema (PostgreSQL, Drizzle ORM).
//
// Conventions:
//  - Every user-owned row has user_id with ON DELETE CASCADE, so account deletion is one statement.
//  - Nutrient values are jsonb maps keyed by registry code (src/lib/nutrients/registry.ts),
//    canonical units. An absent key is unknown; 0 is a measured zero.
//  - Diary entries and supplement intakes carry a snapshot of the record they were logged from,
//    so editing or re-importing a catalogue record never rewrites history.
//  - IDs are UUIDs and stable: they are part of the public API contract (docs/integration-opengym.md).

import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import type { NutrientFlags, NutrientMap } from '@/lib/nutrients/registry'
import type { Serving } from '@/lib/nutrients/calc'

/** The food side's own data, in the one Postgres's `nutrition` schema (root docs/ARCHITECTURE.md). */
export const nutrition = pgSchema('nutrition')

/**
 * The general food data (USDA, NIH DSLD, Open Food Facts lookups, CSV imports): reference data that
 * can be reimported, refreshed or dropped, and is left out of backups (docs/design/FOOD_CATALOGUE.md).
 *
 * `foods`, `food_barcodes`, `supplements` and `supplement_ingredients` are partitioned by `source`
 * (migration 0026): rows with source `user` live in `nutrition.own_*`, every other source in the
 * table of the same name here. Code reads and writes the parent tables declared below and Postgres
 * routes each row. A catalogue row's id is derived from (source, source_id)
 * (`food_catalogue.stable_id`), so a wipe and reseed gives every food back the id your diary,
 * favourites, servings, recipes and stack point at. Those links are therefore plain uuids, not
 * foreign keys.
 */
export const foodCatalogue = pgSchema('food_catalogue')

/** Label facts from Open Food Facts: Nutri-Score and NOVA group. */
export type FoodScores = { nutriscore?: string; nova?: number }

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })
const createdAt = () => ts('created_at').notNull().defaultNow()
const updatedAt = () => ts('updated_at').notNull().defaultNow()

// ------------------------------------------------------------------ accounts --

/** What the app reads of a person's settings. An older account may hold more, which stays as it is. */
export interface UserSettings {
  /** proteinMeal: the choice made in Settings; absent = not chosen, and the app decides from the name */
  mealSlots: { id: string; name: string; proteinMeal?: boolean }[]
  /** more food on training days, less on rest days, same weekly total */
  dayTargets?: import('@/lib/dayTargets').DayTargetsConf
  /** Open Food Facts country (ISO code) a search can stay in */
  offCountry?: string | null
  /** saved meals on certain weekdays (lib/mealPlan.ts) */
  mealPlan?: { id: string; mealId: string; slot: string; days: number[]; /** dates left out */ skip?: string[] }[]
  /** own references for vitamins and minerals, by nutrient code */
  nutrientRefs?: Partial<Record<string, number>>
  /** goal line on the body-weight chart */
  targetWeightKg?: number | null
  /** weekly check-in: the wanted pace in kg per week (negative = lose); absent = from the survey goal */
  checkIn?: { kgPerWeek?: number; /** pace as % of body weight a week (negative = lose); wins over kgPerWeek */ pctPerWeek?: number; paused?: boolean; /** false = no soft landing before the goal weight */ taper?: boolean }
  /** protein and fat in g per kg of body weight: the check-in recalculates the grams from the trend weight */
  macroPerKg?: { protein?: number; fat?: number } | null
  /** answers from the setup survey, kept so a re-run starts from them */
  profile?: {
    goal: 'lose' | 'maintain' | 'gain' | 'recomp'
    pace?: 'easy' | 'normal' | 'fast'
    sex: 'male' | 'female' | 'other'
    /** with sex 'other': which formula and reference values to use; absent = the average of both */
    calcAs?: 'male' | 'female'
    birthYear: number
    heightCm: number
    everyday: 'sitting' | 'mixed' | 'active'
    trainingDays: number
    /** measured resting energy, kcal; replaces the formula */
    restingKcal?: number
  }
  /** the hour (0 to 6) at which a new day starts: what is logged before it counts for the day before */
  dayStartHour?: number
}

export const users = nutrition.table('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash'),
  displayName: text('display_name').notNull(),
  role: text('role', { enum: ['user', 'admin'] }).notNull().default('user'),
  locale: text('locale').notNull().default('en'),
  unitSystem: text('unit_system', { enum: ['metric', 'imperial'] }).notNull().default('metric'),
  energyUnit: text('energy_unit', { enum: ['kcal', 'kj'] }).notNull().default('kcal'),
  theme: text('theme', { enum: ['system', 'dark', 'light'] }).notNull().default('system'),
  settings: jsonb('settings').$type<UserSettings>().notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export interface MacroTargets {
  energy?: number
  protein?: number
  carbohydrate?: number
  fat?: number
  fibre?: number
  sugars?: number
  sodium?: number
  /** daily drinking goal in ml */
  water?: number
}

/** Targets are versioned by date so history is compared with the target that applied then. */
export const nutritionTargets = nutrition.table(
  'nutrition_targets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    effectiveFrom: date('effective_from', { mode: 'string' }).notNull(),
    targets: jsonb('targets').$type<MacroTargets>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('targets_user_date_uq').on(t.userId, t.effectiveFrom)],
)

/**
 * The weekly check-in: what the expenditure estimate said, what it proposed and what the person did.
 * Stored as it was shown, so an old check-in keeps explaining itself after the maths improves.
 */
export const checkIns = nutrition.table(
  'check_ins',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    date: date('date', { mode: 'string' }).notNull(),
    tdee: integer('tdee').notNull(),
    trendKg: real('trend_kg'),
    previous: jsonb('previous').$type<MacroTargets>().notNull(),
    proposed: jsonb('proposed').$type<MacroTargets>().notNull(),
    /** what was saved as targets: the proposal, an edit of it, or null when skipped */
    applied: jsonb('applied').$type<MacroTargets>(),
    explanation: jsonb('explanation').$type<Record<string, unknown>>().notNull(),
    status: text('status', { enum: ['accepted', 'edited', 'skipped'] }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('check_ins_user_date_uq').on(t.userId, t.date)],
)

// ----------------------------------------------------------------- catalogue --

export type FoodSource = 'usda' | 'cnf' | 'off' | 'csv' | 'user'

export const importRuns = foodCatalogue.table('import_runs', {
  id: serial('id').primaryKey(),
  source: text('source').notNull(),
  sourceVersion: text('source_version'),
  fileName: text('file_name'),
  status: text('status', { enum: ['running', 'done', 'failed'] }).notNull().default('running'),
  stats: jsonb('stats').$type<Record<string, number>>().notNull().default({}),
  error: text('error'),
  startedAt: ts('started_at').notNull().defaultNow(),
  finishedAt: ts('finished_at'),
})

export const foods = nutrition.table(
  'foods',
  {
    /** For a catalogue row, food_catalogue.stable_id(source, source_id), set by a trigger. */
    id: uuid('id').notNull().defaultRandom(),
    source: text('source').$type<FoodSource>().notNull(),
    sourceId: text('source_id').notNull(),
    name: text('name').notNull(),
    brand: text('brand'),
    category: text('category'),
    /** Canonical GTIN (see src/lib/barcode.ts); aliases live in food_barcodes. */
    barcode: text('barcode'),
    basisUnit: text('basis_unit', { enum: ['g', 'ml', 'serving'] }).notNull(),
    nutrients: jsonb('nutrients').$type<NutrientMap>().notNull(),
    nutrientFlags: jsonb('nutrient_flags').$type<NutrientFlags>().notNull().default({}),
    density: real('density'),
    servings: jsonb('servings').$type<Serving[]>().notNull().default([]),
    defaultServingId: text('default_serving_id'),
    packageQuantity: real('package_quantity'),
    packageUnit: text('package_unit', { enum: ['g', 'ml'] }),
    ingredientsText: text('ingredients_text'),
    imageUrl: text('image_url'),
    imageLicense: text('image_license'),
    license: text('license').notNull(),
    attribution: text('attribution').notNull(),
    sourceUrl: text('source_url'),
    language: text('language'),
    completeness: real('completeness').notNull().default(0),
    /** the name in other languages, where the source has them (Open Food Facts) */
    names: jsonb('names').$type<Partial<Record<string, string>>>().notNull().default({}),
    /** Nutri-Score / NOVA from the source, when it has them */
    scores: jsonb('scores').$type<FoodScores>().notNull().default({}),
    qualityFlags: jsonb('quality_flags').$type<string[]>().notNull().default([]),
    status: text('status', { enum: ['active', 'pending', 'rejected'] }).notNull().default('active'),
    /** Set for user contributions; pending records are visible to their author only. */
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    reviewNote: text('review_note'),
    /** Set by duplicate detection when a reviewer confirms two records are the same product. */
    duplicateOf: uuid('duplicate_of'),
    /** Lowercased, accent-free name + brand + synonyms for trigram search. */
    searchText: text('search_text').notNull(),
    /** The same for the same food from several sources ("Bananas, raw", "Banana, raw"): search shows one. */
    sameAs: text('same_as'),
    /** How many people scanned the product lately (Open Food Facts); 0 for everything else. */
    popularity: real('popularity').notNull().default(0),
    importRunId: integer('import_run_id').references(() => importRuns.id, { onDelete: 'set null' }),
    importedAt: ts('imported_at').notNull().defaultNow(),
    sourceUpdatedAt: ts('source_updated_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.id, t.source] }),
    uniqueIndex('foods_source_uq').on(t.source, t.sourceId),
    index('foods_barcode_idx').on(t.barcode),
    index('foods_status_idx').on(t.status),
    index('foods_search_trgm').using('gin', sql`${t.searchText} gin_trgm_ops`),
  ],
)

export const foodBarcodes = nutrition.table(
  'food_barcodes',
  {
    barcode: text('barcode').notNull(),
    foodId: uuid('food_id').notNull(),
    /** the food's source: it decides the partition, like foods' */
    source: text('source').$type<FoodSource>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.barcode, t.foodId, t.source] }),
    index('food_barcodes_barcode_idx').on(t.barcode),
    foreignKey({ name: 'food_barcodes_food_fk', columns: [t.foodId, t.source], foreignColumns: [foods.id, foods.source] }).onDelete('cascade'),
  ],
)

export const favouriteFoods = nutrition.table(
  'favourite_foods',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    /** a food's id (catalogue or own): no foreign key, see foodCatalogue */
    foodId: uuid('food_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.foodId] })],
)

/** "My scoop is 32 g": a person's own portion of a catalogue food, never changing the shared record. */
export const userServings = nutrition.table(
  'user_servings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    foodId: uuid('food_id').notNull(),
    label: text('label').notNull(),
    quantity: real('quantity').notNull(),
    unit: text('unit', { enum: ['g', 'ml'] }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('user_servings_uq').on(t.userId, t.foodId, t.label), index('user_servings_user_idx').on(t.userId)],
)

export const recentSearches = nutrition.table(
  'recent_searches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    query: text('query').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('recent_searches_uq').on(t.userId, t.query)],
)

// ------------------------------------------------------------------- recipes --

export interface FoodSnapshot {
  foodId: string | null
  recipeId?: string | null
  source: string
  sourceId: string | null
  name: string
  brand: string | null
  basisUnit: 'g' | 'ml' | 'serving'
  nutrients: NutrientMap
  flags: NutrientFlags
  density: number | null
  servings: Serving[]
  defaultServingId: string | null
  packageQuantity: { quantity: number; unit: 'g' | 'ml' } | null
  license: string | null
  attribution: string | null
  /** catalogue updated_at when the snapshot was taken */
  capturedFrom: string | null
  /** what went into a recipe this time, when the entry was changed from what the recipe says */
  made?: {
    servings: number
    cookedWeightG: number | null
    ingredients: { foodId: string | null; amount: number; unit: string; name: string; brand: string | null; snapshot: FoodSnapshot }[]
  }
}

export const recipes = nutrition.table(
  'recipes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    servings: real('servings').notNull().default(1),
    cookedWeightG: real('cooked_weight_g'),
    notes: text('notes'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('recipes_user_idx').on(t.userId)],
)

export const recipeIngredients = nutrition.table(
  'recipe_ingredients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    recipeId: uuid('recipe_id').notNull().references(() => recipes.id, { onDelete: 'cascade' }),
    position: integer('position').notNull().default(0),
    foodId: uuid('food_id'),
    amount: real('amount').notNull(),
    unit: text('unit').notNull(),
    snapshot: jsonb('snapshot').$type<FoodSnapshot>().notNull(),
  },
  (t) => [index('recipe_ingredients_recipe_idx').on(t.recipeId)],
)

// --------------------------------------------------------------------- diary --

export type EntrySourceKind = 'search' | 'barcode' | 'recent' | 'favourite' | 'custom' | 'recipe' | 'ai_photo' | 'copy' | 'saved_meal' | 'drink' | 'import'

export const diaryEntries = nutrition.table(
  'diary_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    date: date('date', { mode: 'string' }).notNull(),
    mealSlot: text('meal_slot').notNull(),
    position: integer('position').notNull().default(0),
    foodId: uuid('food_id'),
    recipeId: uuid('recipe_id').references(() => recipes.id, { onDelete: 'set null' }),
    sourceKind: text('source_kind').$type<EntrySourceKind>().notNull(),
    name: text('name').notNull(),
    brand: text('brand'),
    amount: real('amount').notNull(),
    unit: text('unit').notNull(),
    equivalentQuantity: real('equivalent_quantity'),
    equivalentUnit: text('equivalent_unit', { enum: ['g', 'ml'] }),
    /** Nutrients for the logged amount (already scaled). */
    nutrients: jsonb('nutrients').$type<NutrientMap>().notNull(),
    nutrientFlags: jsonb('nutrient_flags').$type<NutrientFlags>().notNull().default({}),
    snapshot: jsonb('snapshot').$type<FoodSnapshot>().notNull(),
    /** Portion estimated (AI photo, eyeballed custom entry) rather than weighed. */
    estimated: boolean('estimated').notNull().default(false),
    aiAnalysisId: uuid('ai_analysis_id'),
    note: text('note'),
    /** set on entries that came from another app's export, so that import can be undone */
    importId: uuid('import_id').references(() => userImports.id, { onDelete: 'set null' }),
    /** the saved meal this came from, so a planned meal shows as eaten */
    savedMealId: uuid('saved_meal_id').references((): AnyPgColumn => savedMeals.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('diary_user_date_idx').on(t.userId, t.date), index('diary_user_food_idx').on(t.userId, t.foodId)],
)

/**
 * What the person said about a main meal with nothing in it: not eaten (`skipped`), or eaten and no
 * longer known (`unknown`). Only a skipped one leaves the day fully logged (lib/full-days.ts).
 */
export const mealGaps = nutrition.table(
  'meal_gaps',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    date: date('date', { mode: 'string' }).notNull(),
    mealSlot: text('meal_slot').notNull(),
    answer: text('answer', { enum: ['skipped', 'unknown'] }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.date, t.mealSlot] })],
)

export interface SavedMealItem {
  foodId: string | null
  recipeId: string | null
  name: string
  amount: number
  unit: string
  snapshot: FoodSnapshot
}

export const savedMeals = nutrition.table(
  'saved_meals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    items: jsonb('items').$type<SavedMealItem[]>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('saved_meals_user_idx').on(t.userId)],
)

// --------------------------------------------------------------- supplements --

export type SupplementCategory = 'creatine' | 'protein' | 'preworkout' | 'electrolyte' | 'vitamin' | 'mineral' | 'multivitamin' | 'omega3' | 'other'

export const supplements = nutrition.table(
  'supplements',
  {
    /** For a catalogue row, food_catalogue.stable_id(source, source_id), set by a trigger. */
    id: uuid('id').notNull().defaultRandom(),
    /** null = shared catalogue record (DSLD import); otherwise a user's own product. */
    ownerId: uuid('owner_id').references(() => users.id, { onDelete: 'cascade' }),
    source: text('source', { enum: ['dsld', 'user', 'off'] }).notNull(),
    sourceId: text('source_id').notNull(),
    brand: text('brand'),
    name: text('name').notNull(),
    category: text('category').$type<SupplementCategory>().notNull().default('other'),
    form: text('form', { enum: ['powder', 'capsule', 'tablet', 'softgel', 'liquid', 'gummy', 'other'] }).notNull().default('other'),
    servingQuantity: real('serving_quantity').notNull().default(1),
    servingUnit: text('serving_unit').notNull().default('serving'),
    servingWeightG: real('serving_weight_g'),
    servingsPerContainer: real('servings_per_container'),
    barcode: text('barcode'),
    license: text('license').notNull(),
    attribution: text('attribution').notNull(),
    sourceUrl: text('source_url'),
    searchText: text('search_text').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.id, t.source] }),
    uniqueIndex('supplements_source_uq').on(t.source, t.sourceId),
    index('supplements_barcode_idx').on(t.barcode),
    index('supplements_owner_idx').on(t.ownerId),
    index('supplements_search_trgm').using('gin', sql`${t.searchText} gin_trgm_ops`),
  ],
)

/**
 * One declared ingredient per row.
 *  amountBasis = 'nutrient':  `amount` IS the nutrient (US Supplement Facts declare minerals as
 *                             the element: "Magnesium 200 mg (as citrate)"), or a macro like protein.
 *  amountBasis = 'compound':  `amount` is the weight of a chemical form ("Magnesium citrate 1000 mg").
 *                             elementalAmount is filled only when declared or calculable exactly.
 *  amountBasis = 'ingredient': a non-nutrient ingredient (caffeine, beta-alanine, botanicals).
 */
export const supplementIngredients = nutrition.table(
  'supplement_ingredients',
  {
    id: uuid('id').notNull().defaultRandom(),
    supplementId: uuid('supplement_id').notNull(),
    position: integer('position').notNull().default(0),
    name: text('name').notNull(),
    amount: real('amount'),
    unit: text('unit'),
    form: text('form'),
    amountBasis: text('amount_basis', { enum: ['nutrient', 'compound', 'ingredient'] }).notNull(),
    nutrientCode: text('nutrient_code'),
    /** In the nutrient's canonical unit. */
    elementalAmount: real('elemental_amount'),
    elementalSource: text('elemental_source', { enum: ['declared', 'calculated'] }),
    notes: text('notes'),
    /** the supplement's source: it decides the partition, like supplements' */
    source: text('source', { enum: ['dsld', 'user', 'off'] }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.id, t.source] }),
    index('supplement_ingredients_supp_idx').on(t.supplementId),
    foreignKey({ name: 'supplement_ingredients_supplement_fk', columns: [t.supplementId, t.source], foreignColumns: [supplements.id, supplements.source] }).onDelete('cascade'),
  ],
)

export interface SupplementSchedule {
  /** HH:MM local times */
  times: string[]
  /** 0 = Sunday … 6 = Saturday; empty = every day */
  days: number[]
  servings: number
}

export const userSupplements = nutrition.table(
  'user_supplements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    /** a supplement's id (catalogue or own): no foreign key, see foodCatalogue */
    supplementId: uuid('supplement_id').notNull(),
    schedule: jsonb('schedule').$type<SupplementSchedule>(),
    favourite: boolean('favourite').notNull().default(false),
    countsTowardTotals: boolean('counts_toward_totals').notNull().default(true),
    notes: text('notes'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('user_supplements_uq').on(t.userId, t.supplementId)],
)

export interface SupplementSnapshot {
  supplementId: string
  brand: string | null
  name: string
  category: SupplementCategory
  servingQuantity: number
  servingUnit: string
  servingWeightG: number | null
  barcode: string | null
  source: string
  license: string
  ingredients: {
    name: string
    amount: number | null
    unit: string | null
    form: string | null
    amountBasis: 'nutrient' | 'compound' | 'ingredient'
    nutrientCode: string | null
    elementalAmount: number | null
    elementalSource: 'declared' | 'calculated' | null
  }[]
}

export const supplementIntakes = nutrition.table(
  'supplement_intakes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    supplementId: uuid('supplement_id'),
    date: date('date', { mode: 'string' }).notNull(),
    takenAt: ts('taken_at').notNull().defaultNow(),
    /** The schedule slot this intake fulfils ("08:00"), if it was a scheduled dose. */
    scheduledTime: text('scheduled_time'),
    servings: real('servings').notNull(),
    countsTowardTotals: boolean('counts_toward_totals').notNull().default(true),
    /** Nutrient contribution, computed only from declared or exactly calculated amounts. */
    nutrients: jsonb('nutrients').$type<NutrientMap>().notNull(),
    nutrientFlags: jsonb('nutrient_flags').$type<NutrientFlags>().notNull().default({}),
    snapshot: jsonb('snapshot').$type<SupplementSnapshot>().notNull(),
    notes: text('notes'),
    createdAt: createdAt(),
  },
  (t) => [index('intakes_user_date_idx').on(t.userId, t.date)],
)

// -------------------------------------------------------------------- body --

export const bodyWeights = nutrition.table(
  'body_weights',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    date: date('date', { mode: 'string' }).notNull(),
    weightKg: real('weight_kg').notNull(),
    note: text('note'),
    /** 'opengym' rows came from a linked openGym account, before the gym's records were read here */
    source: text('source', { enum: ['manual', 'opengym'] }).notNull().default('manual'),
    importId: uuid('import_id').references(() => userImports.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('body_weights_user_date_uq').on(t.userId, t.date)],
)

/** A line about the day ("dinner out", "felt flat at training"): for you and the check-in. */
export const dayNotes = nutrition.table(
  'day_notes',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    date: date('date', { mode: 'string' }).notNull(),
    text: text('text').notNull(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.date] })],
)

/** Tape measurements and body fat: one value per kind and day, centimetres (or percent for body fat). */
export const bodyMeasurements = nutrition.table(
  'body_measurements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    date: date('date', { mode: 'string' }).notNull(),
    kind: text('kind', { enum: ['waist', 'hips', 'chest', 'neck', 'arm', 'thigh', 'bodyFat'] }).notNull(),
    value: real('value').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('body_measurements_user_date_kind_uq').on(t.userId, t.date, t.kind)],
)

// --------------------------------------------------------------- idempotency --

/**
 * Answers to writes sent with an Idempotency-Key, so the offline outbox can retry a request
 * whose first attempt reached the server without creating the entry twice. Kept for 7 days.
 */
export const idempotencyKeys = nutrition.table(
  'idempotency_keys',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    status: integer('status').notNull(),
    response: jsonb('response'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
)

// ------------------------------------------------------------------- retired --

// Tables of features ForkLift cut. No code reads or writes them, and the next release after this one
// drops them (#244): an older server may still be running against this database until then. They stay
// declared so that `pnpm db:generate` does not write that migration early.

export const sessions = nutrition.table(
  'sessions',
  {
    /** sha256 of the cookie token; the token itself is never stored. */
    id: text('id').primaryKey(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: ts('expires_at').notNull(),
    createdAt: createdAt(),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
    userAgent: text('user_agent'),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
)

/** Personal access tokens for the versioned integration API (e.g. a future openGym link). */
export const apiTokens = nutrition.table(
  'api_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    /** Last four characters, so the user can tell tokens apart. */
    hint: text('hint').notNull(),
    scopes: jsonb('scopes').$type<string[]>().notNull(),
    createdAt: createdAt(),
    lastUsedAt: ts('last_used_at'),
    revokedAt: ts('revoked_at'),
  },
  (t) => [index('api_tokens_user_idx').on(t.userId)],
)

/**
 * A way in for one more person on a server whose registration is closed. The admin makes a code,
 * hands it over, and it lets exactly one account be created before it expires. Only the hash is
 * stored.
 */
export const invites = nutrition.table('invites', {
  id: uuid('id').primaryKey().defaultRandom(),
  codeHash: text('code_hash').notNull().unique(),
  /** who it is for, as the admin typed it */
  note: text('note'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
  usedBy: uuid('used_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
})

/**
 * Short pairing codes for linking another app (openGym) without copying a token by hand:
 * shown once in Settings, valid ten minutes, single use, stored hashed. Redeeming one creates an
 * api_tokens row with the code's scopes.
 */
export const pairCodes = nutrition.table(
  'pair_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull().unique(),
    scopes: jsonb('scopes').$type<string[]>().notNull(),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
    tokenId: uuid('token_id').references(() => apiTokens.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('pair_codes_user_idx').on(t.userId)],
)

/** One file (or a few) a person imported from another app; deleting what it added is one tap. */
export const userImports = nutrition.table('user_imports', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  app: text('app').notNull(),
  fileNames: jsonb('file_names').$type<string[]>().notNull().default([]),
  stats: jsonb('stats').$type<{ entries: number; weights: number; days: number; skipped: number; duplicates: number; from: string | null; to: string | null; /** own foods and recipes it added (absent on older imports) */ foods?: number; /** the goal weight it set, when there was none */ goalKg?: number | null }>().notNull(),
  createdAt: createdAt(),
  undoneAt: ts('undone_at'),
})

/** A linked openGym account: its server and the session token its pairing code was redeemed for. */
export const opengymLinks = nutrition.table('opengym_links', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  baseUrl: text('base_url').notNull(),
  token: text('token').notNull(),
  remoteName: text('remote_name'),
  lastSyncAt: ts('last_sync_at'),
  lastError: text('last_error'),
  imported: integer('imported').notNull().default(0),
  /** completed workouts, summarised at each sync (date, name, minutes, sets, records) */
  workouts: jsonb('workouts').$type<unknown[]>().notNull().default([]),
  /** the plan from the sync day on: ISO date -> routine name, or 'rest' */
  plan: jsonb('plan').$type<Record<string, string>>().notNull().default({}),
  createdAt: createdAt(),
})

export const aiAnalyses = nutrition.table(
  'ai_analyses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    status: text('status', { enum: ['pending', 'done', 'failed', 'confirmed', 'discarded'] }).notNull(),
    imagePath: text('image_path'),
    imageExpiresAt: ts('image_expires_at'),
    result: jsonb('result'),
    error: text('error'),
    createdAt: createdAt(),
    confirmedAt: ts('confirmed_at'),
  },
  (t) => [index('ai_analyses_user_idx').on(t.userId)],
)

/** A browser or installed app that receives web push for this user (water reminders). */
export const pushSubscriptions = nutrition.table(
  'push_subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('push_subscriptions_endpoint_uq').on(t.endpoint)],
)

/** Server-wide values the app creates for itself once (the VAPID key pair for web push). */
export const appConfig = nutrition.table('app_config', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: updatedAt(),
})
