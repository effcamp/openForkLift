/* The exercise catalogue (#252): the list of exercises, the drawings' aliases and the muscle model,
   with the version of that data. scripts/catalogue/build.mjs generates data.js, texts/ and
   version.json from catalogue/, the one place exercises are edited.

   Every build of the app has this copy built in, so it works on first launch and offline. The API
   serves its own copy (src/services/api/trpc/router.ts `exercises.*`), and the server updates with
   every release while a phone keeps the app it has: the app downloads the server's catalogue when
   its serial is higher, keeps it on the device and starts with it from then on
   (src/apps/client/lib/catalogue-update.ts). Exercise ids never change, so history, routines and
   per-exercise settings mean the same in every version.

   Whoever starts the program picks the catalogue (setActiveCatalogue) before anything reads it:
   @forklift/core builds its indexes from activeCatalogue() once, when it loads. */
import { ALIAS, EXERCISES, MUSCLES } from './data.js'
import VERSION from './version.json' with { type: 'json' }

/** An exercise as the catalogue lists it; @forklift/core/model's Exercise has every field. */
export interface CatalogueRow {
  id: string
  /** Name. */
  n: string
  /** Body part, equipment, target muscle. */
  bp: string
  eq: string
  tg: string
  /** The first secondary muscle, and all of them. */
  mg: string
  sm: string[]
  /** Kind (strength, cardio…), movement pattern, mechanics, machine kind. */
  cat?: string
  pt?: string
  mc?: string
  mk?: string
  /** A hold (timed), assisted, tracked by distance. */
  hd?: 1
  assisted?: true
  ds?: 1
  /** What it needs besides its equipment. */
  nd?: string[]
  [field: string]: unknown
}

/** The muscle model of one exercise, laid over its row by @forklift/core/exercises. */
export interface MuscleModel {
  bp?: string
  primaries?: string[]
  secondaries?: string[]
  muscleWeights?: Record<string, number>
}

/** The catalogue's data version: `serial` goes up by one with every change, `hash` is of the content. */
export interface CatalogueVersion {
  serial: number
  hash: string
  /** `<serial>-<hash>`, for people and logs. */
  version: string
}

export interface Catalogue extends CatalogueVersion {
  exercises: CatalogueRow[]
  alias: Record<string, string>
  muscles: Record<string, MuscleModel>
}

/** Each exercise's instruction steps and description, by id. */
export interface CatalogueTexts extends CatalogueVersion {
  steps: Partial<Record<string, string[]>>
  descriptions: Partial<Record<string, string>>
}

/** The version of the copy built into this program. */
export const BUILT_IN_VERSION: CatalogueVersion = VERSION

let builtIn: Catalogue | null = null
/** The copy built into this program, parsed the first time it is asked for. */
export function builtInCatalogue(): Catalogue {
  builtIn ??= {
    ...BUILT_IN_VERSION,
    exercises: JSON.parse(EXERCISES) as CatalogueRow[],
    alias: JSON.parse(ALIAS) as Record<string, string>,
    muscles: JSON.parse(MUSCLES) as Record<string, MuscleModel>
  }
  return builtIn
}

/** The built-in copy's texts: a few MB, so in chunks of their own, loaded when first shown. */
export async function builtInTexts(): Promise<CatalogueTexts> {
  const [steps, descriptions] = await Promise.all([import('./texts/steps.js'), import('./texts/descriptions.js')])
  return { ...BUILT_IN_VERSION, steps: steps.default, descriptions: descriptions.default }
}

let active: Catalogue | null = null
let read = false

/** The catalogue this program runs on: one it was given (setActiveCatalogue), or the built-in one. */
export function activeCatalogue(): Catalogue {
  read = true
  return active ?? builtInCatalogue()
}

/** Runs the program on `catalogue` instead of the built-in one. Only before anything has read the
 * catalogue: @forklift/core indexes it once, so a later swap would leave it half on each. False
 * (and nothing changed) when it is too late. */
export function setActiveCatalogue(catalogue: Catalogue): boolean {
  if (read) return false
  active = catalogue
  return true
}

/** Whether the active catalogue is the built-in one. */
export const runsBuiltIn = (): boolean => !active

/** The active catalogue's version, without reading (or parsing) the catalogue itself. */
export const activeVersion = (): CatalogueVersion => {
  const { serial, hash, version } = active ?? BUILT_IN_VERSION
  return { serial, hash, version }
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const isVersion = (x: Record<string, unknown>): boolean =>
  Number.isInteger(x.serial) && (x.serial as number) > 0 && typeof x.hash === 'string' && typeof x.version === 'string'
const isStrings = (x: unknown): boolean => Array.isArray(x) && x.every(s => typeof s === 'string')

/** Whether `x` is a whole catalogue: what a download or the device's copy is checked with before it
 * is used. Checks every row's id and name, which every screen leans on. */
export function isCatalogue(x: unknown): x is Catalogue {
  if (!isObject(x) || !isVersion(x) || !Array.isArray(x.exercises) || !x.exercises.length) return false
  if (!isObject(x.alias) || !isObject(x.muscles)) return false
  return x.exercises.every(
    e => isObject(e) && typeof e.id === 'string' && e.id !== '' && typeof e.n === 'string' && isStrings(e.sm)
  )
}

/** Whether `x` is a catalogue's texts. */
export function isCatalogueTexts(x: unknown): x is CatalogueTexts {
  return isObject(x) && isVersion(x) && isObject(x.steps) && isObject(x.descriptions)
}
