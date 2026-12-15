// Types for exercises-data.js, which scripts/catalogue/build.mjs generates from catalogue/.
import type { Exercise } from '../types/model.ts'

/** A catalogue exercise as the generated list carries it. */
export interface CatalogueExercise extends Exercise {
  bp: string
  eq: string
  tg: string
  img: string
  gif: string
}

/** Every catalogue exercise, in catalogue order. */
export declare const EXDB: CatalogueExercise[]
/** The id of a drawing that is no exercise of its own, to the exercise it draws. */
export declare const EXALIAS: Record<string, string>
