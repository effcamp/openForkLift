// The exercise list this program runs on (@forklift/exercise-catalogue): the built-in copy, or the
// one the program was started with (setActiveCatalogue), read once when this module loads.
import { activeCatalogue } from '@forklift/exercise-catalogue'
import type { Exercise } from './model.ts'

/** A catalogue exercise as the list carries it. */
export interface CatalogueExercise extends Exercise {
  bp: string
  eq: string
  tg: string
}

const catalogue = activeCatalogue()

/** Every catalogue exercise, in catalogue order. */
export const EXDB = catalogue.exercises as CatalogueExercise[]
/** The id of a drawing that is no exercise of its own, to the exercise it draws. */
export const EXALIAS: Record<string, string> = catalogue.alias
/** The muscle model per exercise id, laid over its row by exercises.ts. */
export const MUSCLE_MAP = catalogue.muscles as Partial<Record<string, Partial<Exercise>>>
/** The catalogue's version. */
export const CATALOGUE_VERSION: string = catalogue.version
