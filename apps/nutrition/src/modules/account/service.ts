import { rm } from 'node:fs/promises'
import { cleanPlan, MAX_PLAN } from '@/lib/mealPlan'
import { offCountryTag } from '@/lib/offCountry'
import { cleanStats } from '@/lib/statsLayout'
import path from 'node:path'
import { count, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { DRI_CODES } from '@/lib/nutrients/dri'
import type { NutrientCode } from '@/lib/nutrients/registry'
import type { Db } from '@/db'
import {
  aiAnalyses,
  apiTokens,
  diaryEntries,
  favouriteFoods,
  foods,
  nutritionTargets,
  recentSearches,
  recipeIngredients,
  recipes,
  savedMeals,
  sessions,
  supplementIngredients,
  supplementIntakes,
  supplements,
  userSupplements,
  users,
  type MacroTargets,
  type UserSettings,
  userServings,
  checkIns,
  userImports
} from '@/db/schema'
import { config } from '@/server/config'
import { HttpError } from '@/server/http'
import type { User } from '@/server/session'
import { LOCALE_IDS, type Locale } from '@/i18n/locales'

export const DEFAULT_SETTINGS: UserSettings = {
  mealSlots: [
    { id: 'breakfast', name: 'Breakfast' },
    { id: 'lunch', name: 'Lunch' },
    { id: 'dinner', name: 'Dinner' },
    { id: 'snacks', name: 'Snacks' }
  ],
  photoRetentionDays: 0,
  aiPhotoConsent: false,
  showMicronutrients: ['sodium', 'potassium', 'calcium', 'magnesium', 'iron', 'zinc', 'vitamin_c', 'vitamin_d']
}

const DEFAULT_MEAL_NAMES: Record<string, Record<string, string>> = {
  en: { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snacks: 'Snacks' },
  de: { breakfast: 'Frühstück', lunch: 'Mittagessen', dinner: 'Abendessen', snacks: 'Snacks' },
  fr: { breakfast: 'Petit-déjeuner', lunch: 'Déjeuner', dinner: 'Dîner', snacks: 'En-cas' },
  it: { breakfast: 'Colazione', lunch: 'Pranzo', dinner: 'Cena', snacks: 'Spuntini' },
  es: { breakfast: 'Desayuno', lunch: 'Almuerzo', dinner: 'Cena', snacks: 'Tentempiés' },
  pt: { breakfast: 'Pequeno-almoço', lunch: 'Almoço', dinner: 'Jantar', snacks: 'Lanches' },
  vi: { breakfast: 'Bữa sáng', lunch: 'Bữa trưa', dinner: 'Bữa tối', snacks: 'Ăn vặt' },
  'zh-Hans': { breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snacks: '加餐' },
  'zh-Hant': { breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snacks: '點心' }
}

/** Default meal names follow the language as long as the user has not renamed them. */
function localizeSlots(slots: UserSettings['mealSlots'], from: string, to: string): UserSettings['mealSlots'] {
  const a = DEFAULT_MEAL_NAMES[from] ?? DEFAULT_MEAL_NAMES.en
  const b = DEFAULT_MEAL_NAMES[to] ?? DEFAULT_MEAL_NAMES.en
  return slots.map(s => (a[s.id] && a[s.id] === s.name && b[s.id] ? { ...s, name: b[s.id] } : s))
}

/**
 * A user row with the default settings. The one API has a single local user (local.ts); nutrition's
 * own sign-up and sign-in went with its Next.js app (docs/WAVE3.md, step 3), so this is what the
 * tests use to make the people they sign in as (tests/helpers.ts).
 */
export async function createUser(
  db: Db,
  input: { email: string; displayName: string; locale?: Locale }
): Promise<User> {
  const [{ n }] = await db.select({ n: count() }).from(users)
  const locale = input.locale ?? 'en'
  const [u] = await db
    .insert(users)
    .values({
      email: input.email,
      passwordHash: null,
      displayName: input.displayName,
      role: n === 0 ? 'admin' : 'user',
      locale,
      settings: { ...DEFAULT_SETTINGS, mealSlots: localizeSlots(DEFAULT_SETTINGS.mealSlots, 'en', locale) }
    })
    .returning()
  return u
}

/** a real clock time, 00:00 to 23:59 */
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/

const mealSlot = z.object({ id: z.string().regex(/^[a-z0-9_-]{1,32}$/), name: z.string().trim().min(1).max(40) })

export const updateMeSchema = z.object({
  displayName: z.string().trim().min(1).max(60).optional(),
  locale: z.enum(LOCALE_IDS).optional(),
  unitSystem: z.enum(['metric', 'imperial']).optional(),
  energyUnit: z.enum(['kcal', 'kj']).optional(),
  theme: z.enum(['system', 'dark', 'light']).optional(),
  settings: z
    .object({
      mealSlots: z.array(mealSlot).min(1).max(10).optional(),
      photoRetentionDays: z.number().int().min(0).max(365).optional(),
      aiPhotoConsent: z.boolean().optional(),
      showMicronutrients: z.array(z.string().max(40)).max(20).optional(),
      onboarded: z.boolean().optional(),
      timezone: z.string().max(60).optional(),
      waterReminders: z
        .object({
          enabled: z.boolean(),
          from: z.string().regex(/^\d{2}:\d{2}$/),
          to: z.string().regex(/^\d{2}:\d{2}$/),
          everyMin: z.number().int().min(30).max(360)
        })
        .optional(),
      supplementReminders: z.boolean().optional(),
      weeklySummary: z.boolean().optional(),
      gettingStartedDone: z.boolean().optional(),
      logReminder: z.object({ enabled: z.boolean(), time: z.string().regex(/^\d{2}:\d{2}$/) }).optional(),
      proteinNudge: z.object({ enabled: z.boolean(), time: z.string().regex(/^\d{2}:\d{2}$/) }).optional(),
      weighInReminder: z.object({ enabled: z.boolean(), time: z.string().regex(/^\d{2}:\d{2}$/) }).optional(),
      dayTargets: z
        .object({
          enabled: z.boolean(),
          source: z.enum(['weekdays', 'gym', 'opengym', 'custom']),
          weekdays: z
            .array(z.number().int().min(0).max(6))
            .max(7)
            .transform(w => [...new Set(w)]),
          extraKcal: z.number().int().min(50).max(1000),
          perDay: z.array(z.number().int().min(-1500).max(1500)).length(7).optional()
        })
        .optional(),
      checkIn: z
        .object({
          kgPerWeek: z.number().min(-1.5).max(1).optional(),
          pctPerWeek: z.number().min(-1.5).max(1).optional(),
          paused: z.boolean().optional(),
          taper: z.boolean().optional()
        })
        .optional(),
      dayStartHour: z.number().int().min(0).max(6).optional(),
      macroPerKg: z
        .object({ protein: z.number().min(0.5).max(4).optional(), fat: z.number().min(0.3).max(2.5).optional() })
        .nullable()
        .optional(),
      /** your own reference for a vitamin or mineral (a doctor's iron target), instead of the adult value */
      nutrientRefs: z
        .partialRecord(z.enum(DRI_CODES as [NutrientCode, ...NutrientCode[]]), z.number().positive().max(100000))
        .optional(),
      seenNews: z.string().max(20).optional(),
      /** Stats cards (#47): order and what is switched off; unknown ids are dropped, null goes back to the default */
      stats: z
        .object({ order: z.array(z.string().max(24)).max(24), hidden: z.array(z.string().max(24)).max(24) })
        .transform(v => cleanStats(v))
        .nullable()
        .optional(),
      /** Open Food Facts searches can ask for products sold in this country (ISO code), null = everywhere */
      offCountry: z
        .string()
        .regex(/^[A-Z]{2}$/)
        .refine(c => offCountryTag(c) !== null, 'Unknown country')
        .nullable()
        .optional(),
      /** saved meals on certain weekdays, shown on Today until eaten (lib/mealPlan.ts) */
      mealPlan: z
        .array(
          z.object({
            id: z.string().regex(/^[a-z0-9]{1,12}$/),
            mealId: z.uuid(),
            slot: z.string().regex(/^[a-z0-9_-]{1,32}$/),
            days: z.array(z.number().int().min(0).max(6)).max(7)
          })
        )
        .max(MAX_PLAN * 2)
        .transform(p => cleanPlan(p))
        .optional(),
      /** no push inside this window, in the person's own time zone */
      quietHours: z
        .object({ enabled: z.boolean(), from: z.string().regex(CLOCK), to: z.string().regex(CLOCK) })
        .optional(),
      targetWeightKg: z.number().min(20).max(400).nullable().optional(),
      targetWeightSource: z.enum(['opengym', 'manual']).optional(),
      rings: z
        .array(
          z.object({
            metric: z.enum(['energy', 'protein', 'carbohydrate', 'fat', 'fibre', 'water', 'supplements']),
            color: z.union([
              z.enum([
                'pearl',
                'coral',
                'amber',
                'lime',
                'jade',
                'sky',
                'violet',
                'rose',
                'slate',
                'cherry',
                'tangerine',
                'lemon',
                'leaf',
                'aqua',
                'cobalt',
                'grape',
                'fuchsia'
              ]),
              z.string().regex(/^#[0-9a-fA-F]{6}$/)
            ])
          })
        )
        .min(1)
        .max(4)
        .refine(r => new Set(r.map(x => x.metric)).size === r.length, 'Each goal can have one ring')
        .optional(),
      profile: z
        .object({
          goal: z.enum(['lose', 'maintain', 'gain', 'recomp']),
          pace: z.enum(['easy', 'normal', 'fast']).optional(),
          sex: z.enum(['male', 'female', 'other']),
          calcAs: z.enum(['male', 'female']).optional(),
          birthYear: z.number().int().min(1900).max(2100),
          heightCm: z.number().min(50).max(260),
          everyday: z.enum(['sitting', 'mixed', 'active']),
          trainingDays: z.number().int().min(0).max(7),
          restingKcal: z.number().min(600).max(5000).optional()
        })
        .optional()
    })
    .optional()
})

export async function updateMe(db: Db, user: User, input: z.infer<typeof updateMeSchema>): Promise<User> {
  const ids = input.settings?.mealSlots?.map(s => s.id)
  if (ids && new Set(ids).size !== ids.length)
    throw new HttpError(400, 'duplicate_slot', 'Meal slot ids must be unique')
  let settings = input.settings ? { ...user.settings, ...input.settings } : user.settings
  if (input.locale && input.locale !== user.locale && !input.settings?.mealSlots)
    settings = { ...settings, mealSlots: localizeSlots(settings.mealSlots, user.locale, input.locale) }
  const { settings: _s, ...rest } = input
  const [u] = await db
    .update(users)
    .set({ ...rest, settings, updatedAt: new Date() })
    .where(eq(users.id, user.id))
    .returning()
  return u
}

export const targetsSchema = z.object({
  effectiveFrom: z.iso.date(),
  targets: z.object({
    energy: z.number().min(0).max(20000).optional(),
    protein: z.number().min(0).max(1000).optional(),
    carbohydrate: z.number().min(0).max(2000).optional(),
    fat: z.number().min(0).max(1000).optional(),
    fibre: z.number().min(0).max(300).optional(),
    sugars: z.number().min(0).max(1000).optional(),
    sodium: z.number().min(0).max(20000).optional(),
    water: z.number().min(0).max(10000).optional()
  })
})

export async function setTargets(db: Db, userId: string, input: z.infer<typeof targetsSchema>) {
  const [row] = await db
    .insert(nutritionTargets)
    .values({ userId, effectiveFrom: input.effectiveFrom, targets: input.targets })
    .onConflictDoUpdate({
      target: [nutritionTargets.userId, nutritionTargets.effectiveFrom],
      set: { targets: input.targets }
    })
    .returning()
  return row
}

export async function targetHistory(db: Db, userId: string) {
  return db
    .select()
    .from(nutritionTargets)
    .where(eq(nutritionTargets.userId, userId))
    .orderBy(nutritionTargets.effectiveFrom)
}

/**
 * The targets in effect on each date: the latest row with effectiveFrom <= date. Days before
 * the very first targets use those first ones, so history logged before setting goals still
 * has something to be measured against.
 */
export function targetsOn(
  history: { effectiveFrom: string; targets: MacroTargets }[],
  date: string
): MacroTargets | null {
  let cur: MacroTargets | null = history[0]?.targets ?? null
  for (const h of history) if (h.effectiveFrom <= date) cur = h.targets
  return cur
}

// ----------------------------------------------------------- export / delete --

/** Everything stored about a user, as plain JSON. */
export async function exportUserData(db: Db, user: User) {
  const uid = user.id
  const myRecipes = await db.select().from(recipes).where(eq(recipes.userId, uid))
  const ingredients = myRecipes.length
    ? await db
        .select()
        .from(recipeIngredients)
        .where(
          inArray(
            recipeIngredients.recipeId,
            myRecipes.map(r => r.id)
          )
        )
    : []
  const mySupps = await db.select().from(supplements).where(eq(supplements.ownerId, uid))
  const suppIngr = mySupps.length
    ? await db
        .select()
        .from(supplementIngredients)
        .where(
          inArray(
            supplementIngredients.supplementId,
            mySupps.map(s => s.id)
          )
        )
    : []
  return {
    format: 'opennutrition-export',
    version: 1,
    exportedAt: new Date().toISOString(),
    account: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      locale: user.locale,
      unitSystem: user.unitSystem,
      energyUnit: user.energyUnit,
      settings: user.settings,
      createdAt: user.createdAt
    },
    targets: await db.select().from(nutritionTargets).where(eq(nutritionTargets.userId, uid)),
    diary: await db.select().from(diaryEntries).where(eq(diaryEntries.userId, uid)).orderBy(diaryEntries.date),
    recipes: myRecipes.map(r => ({ ...r, ingredients: ingredients.filter(i => i.recipeId === r.id) })),
    savedMeals: await db.select().from(savedMeals).where(eq(savedMeals.userId, uid)),
    favouriteFoods: await db.select().from(favouriteFoods).where(eq(favouriteFoods.userId, uid)),
    servings: await db.select().from(userServings).where(eq(userServings.userId, uid)),
    checkIns: await db.select().from(checkIns).where(eq(checkIns.userId, uid)).orderBy(checkIns.date),
    imports: await db.select().from(userImports).where(eq(userImports.userId, uid)),
    contributedFoods: await db.select().from(foods).where(eq(foods.createdBy, uid)),
    supplements: mySupps.map(s => ({ ...s, ingredients: suppIngr.filter(i => i.supplementId === s.id) })),
    supplementStack: await db.select().from(userSupplements).where(eq(userSupplements.userId, uid)),
    supplementIntakes: await db
      .select()
      .from(supplementIntakes)
      .where(eq(supplementIntakes.userId, uid))
      .orderBy(supplementIntakes.date),
    // weigh-ins, measurements and day notes are the gym's records, in the gym app's backup
    aiAnalyses: (await db.select().from(aiAnalyses).where(eq(aiAnalyses.userId, uid))).map(
      ({ imagePath: _p, ...a }) => a
    ),
    recentSearches: await db.select().from(recentSearches).where(eq(recentSearches.userId, uid)),
    apiTokens: (await db.select().from(apiTokens).where(eq(apiTokens.userId, uid))).map(({ tokenHash: _h, ...t }) => t)
  }
}
