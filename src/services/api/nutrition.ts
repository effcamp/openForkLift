/* Nutrition inside this API (docs/ARCHITECTURE.md): its operations, built into one file by
 * src/packages/food/build.mjs, run on the same database behind this server's sign-in, for
 * the owner only. They are the `food.*` procedures (trpc/food/router.ts), plus the food export.
 *
 * The bundle is FORKLIFT_NUTRITION_API in the image (/opt/forklift-nutrition/api.mjs), else the
 * build in the repo. Without one these calls answer 503 and the rest of the server runs as before.
 */
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { HttpError } from './http-error.ts'
import type { CallFood, FoodOp } from '@forklift/contract/food/ops'
import type { FoodConfig } from '@forklift/env/food'
import type { ApiConfig } from './config.ts'
import { DAY_MS } from '@forklift/core/time'

/** Which export: null for what the request leaves out. */
export interface ExportAsked {
  format: string | null
  kind: string | null
}
/** The food export: a file to download, or the food part of the app's backup. */
export interface FoodFile {
  type: string
  name: string
  text: string
}
/* What the bundle (src/packages/food/build.mjs) exports. The body and training sources
 * are nutrition's own types (BodySource, TrainingSource in src/packages/food/modules); the bundle
 * takes them as they are, so they pass through here unchecked. */
interface Bundle {
  open(url: string, settings: FoodConfig): Promise<unknown>
  useBodySource(source: object): void
  useTrainingSource(source: object): void
  loadCatalogue(log: (line: string) => void): Promise<boolean>
  /** Puts right what an earlier version stored wrong, once; how many foods, or null when that was done before. */
  fixCatalogue(): Promise<number | null>
  refreshProducts(url: string, settings: FoodConfig, log: (line: string) => void): Promise<void>
  /** One operation, for the owner, its input already parsed (src/packages/food/ops.ts). */
  callFood(op: FoodOp, input?: unknown): Promise<unknown>
  /** The files of the foods' pictures (src/packages/food/modules/foods/details.ts). */
  pictureHashes(): Promise<string[]>
  /** The export, as JSON or (`format` csv) one table of it (src/packages/food/export.ts). */
  exportFood(asked: ExportAsked): Promise<FoodFile>
  /** What an error an operation threw tells the caller; null for a real fault. */
  refusal(e: unknown): { status: number; code: string; message: string; details?: unknown } | null
}
interface Log {
  log(msg: string): void
  warn(msg: string): void
  error(msg: string): void
}
export interface NutritionOptions {
  /** The server's settings: food takes its own from them (src/packages/env/food.ts). */
  config: ApiConfig
  body?: object
  training?: object
  log?: Log
}

const BUILT_HERE = fileURLToPath(new URL('../../packages/food/dist/api.mjs', import.meta.url))

let api: Bundle | null = null
let failed: string | null = null

/** Whether food answers: the bundle is loaded and its tables are up to date. */
export const nutritionReady = (): boolean => !!api

// Loads the bundle and migrates nutrition's tables. Retried by the caller's own loop: a database
// that is not up yet is the same wait as for the gym's tables.
export async function openNutrition({ config, body, training, log = console }: NutritionOptions): Promise<boolean> {
  const bundle = config.FORKLIFT_NUTRITION_API ?? BUILT_HERE
  if (!fs.existsSync(bundle)) {
    failed = 'the nutrition API is not built (pnpm --filter @forklift/food build)'
    log.warn(`gym-api: ${failed}; food answers 503`)
    return false
  }
  const mod = (await import(pathToFileURL(bundle).href)) as Bundle
  await mod.open(config.DATABASE_URL, config)
  // Weigh-ins and day notes come from the gym's records (docs/design/SYNC.md).
  if (body) mod.useBodySource(body)
  // Training-day targets and the check-in's lifts read the gym's workouts (step 3, area 6).
  if (training) mod.useTrainingSource(training)
  api = mod
  failed = null
  await readFoodPictures()
  log.log(`gym-api: nutrition is ready`)
  // The bundled food data (USDA, the Canadian Nutrient File, a few NIH supplement labels) is loaded in
  // the background: all of it on a new server, what a new version added on an upgrade, so food search
  // works without a one-off job. On in the image (NODE_ENV=production); NUTRITION_SEED_ON_START=1 or 0
  // says so elsewhere. Then the products of OFF_COUNTRY, looked at again every day.
  const seed = config.NUTRITION_SEED_ON_START ?? config.NODE_ENV === 'production'
  void fixCatalogue(mod, log).then(() => (seed ? fillCatalogue(mod, config, log) : undefined))
  return true
}

const why = (e: unknown) => (e instanceof Error ? e.message : String(e))

// Before the products are read again, so that the two don't write the same ones at once.
async function fixCatalogue(mod: Bundle, log: Log): Promise<void> {
  try {
    const n = await mod.fixCatalogue()
    if (n) log.log(`gym-api: corrected the servings of ${n} stored products`)
  } catch (e) {
    log.error(`gym-api: stored products were not corrected (next start tries again): ${why(e)}`)
  }
}

async function fillCatalogue(mod: Bundle, config: ApiConfig, log: Log): Promise<void> {
  try {
    await mod.loadCatalogue(line => log.log(`gym-api: seeded ${line}`))
  } catch (e) {
    log.error(`gym-api: the food catalogue was not seeded (next start tries again): ${why(e)}`)
  }
  if (!config.OFF_COUNTRY || !config.OFF_ENABLED) return
  const refresh = () =>
    mod
      .refreshProducts(config.DATABASE_URL, config, line => log.log(`gym-api: loaded ${line}`))
      .catch((e: unknown) =>
        log.error(`gym-api: Open Food Facts products were not loaded (tomorrow tries again): ${why(e)}`)
      )
  setInterval(() => void refresh(), DAY_MS).unref()
  await refresh()
}

/* Runs nutrition's code for the owner. A refusal comes out as an HttpError, with nutrition's own code
 * and details; before the bundle is loaded, a 503. */
async function run<T>(work: (api: Bundle) => Promise<T>): Promise<T> {
  if (!api) throw new HttpError(503, failed || 'the nutrition API is starting', { code: 'nutrition-not-ready' })
  try {
    return await work(api)
  } catch (e) {
    const r = api.refusal(e)
    if (!r) throw e
    // How long to wait goes where every other 429 of this API has it.
    const wait = r.status === 429 ? (r.details as { retryAfter?: number } | undefined)?.retryAfter : undefined
    if (wait !== undefined)
      throw new HttpError(429, r.message, {
        code: r.code,
        extra: { retryAfter: wait },
        headers: { 'Retry-After': String(wait) }
      })
    throw new HttpError(r.status, r.message, {
      code: r.code,
      ...(r.details === undefined ? {} : { extra: { details: r.details } })
    })
  }
}

/* One of nutrition's operations: what the `food.*` procedures call. The types are the contract's
 * (trpc/food/ops.ts), which nutrition's own code is checked against. */
export const callFood = (async (op: FoodOp, input?: unknown) => {
  const answer = await run(api => api.callFood(op, input))
  if (CHANGES_PICTURES.has(op)) await readFoodPictures()
  return answer
}) as CallFood

const CHANGES_PICTURES = new Set<FoodOp>(['foods.addPicture', 'foods.removePicture', 'foods.remove'])
let pictures: ReadonlySet<string> | null = null
let reading: Promise<void> = Promise.resolve()
/** The media files that foods' pictures are, small ones too. Null while that is not known: then nothing may be cleaned up. */
export const foodPictures = (): ReadonlySet<string> | null => pictures
/** Reads them again, one read after the other, so that the last one is the newest. */
export function readFoodPictures(): Promise<void> {
  const read = async () => {
    try {
      pictures = api && new Set(await api.pictureHashes())
    } catch {
      pictures = null
    }
  }
  reading = reading.then(read)
  return reading
}

export const exportFood = (asked: ExportAsked): Promise<FoodFile> => run(api => api.exportFood(asked))
