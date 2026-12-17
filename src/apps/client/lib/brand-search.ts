// Search finds an exercise by the machine brand you gave it at a gym (#1082, thanks @lodepav,
// whose #1211 had the idea). Brands live on exercises kept per gym (core/gym-split.ts, S.exGym) and
// on the entries logged on them. "Life Fitness", "lifefitness" and "life fit" all reach it; words
// of the search that are not part of the brand narrow by name, so "life fitness press" keeps the
// presses. A brand word needs two letters, so "a" does not reach every brand. Nothing is stored.
import { cleanBrand } from '@forklift/core/gym-split'
import { searchExercises } from '@forklift/core/exercises'
import { textOf } from '@forklift/core/text'
import type { Exercise } from '@forklift/core/model'

type Obj = Record<string, unknown>
/** What the brand search reads of the profile. */
export interface BrandState {
  exGym?: unknown
  workouts?: unknown
}

const isMap = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
/** A brand or a search word as compared: lower case, no accents, no spaces or punctuation. */
export const brandKey = (s: unknown): string =>
  textOf(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '')

// Built once per S.exGym and workouts list: the search asks on every keystroke.
let memo: { exGym: Obj | null; workouts: unknown[] | null; index: Map<string, string[]> } | null = null

// One more brand for the exercise, once whatever its case or spacing.
function addBrand(index: Map<string, string[]>, id: string, raw: unknown): void {
  const b = cleanBrand(raw)
  if (!brandKey(b)) return
  const list = index.get(id) ?? []
  if (!list.some(x => brandKey(x) === brandKey(b))) list.push(b)
  index.set(id, list)
}

// The brands of each split exercise: those set on it, then those its sets were logged with.
function buildIndex(exGym: Obj | null, workouts: unknown[] | null): Map<string, string[]> {
  const index = new Map<string, string[]>()
  const gymOf = (id: string): Obj | null => {
    const g = exGym?.[id]
    return isMap(g) ? g : null
  }
  const split = (id: string): boolean => gymOf(id)?.split === true
  const add = (id: string, raw: unknown) => addBrand(index, id, raw)
  for (const id of Object.keys(exGym ?? {})) {
    const brands = gymOf(id)?.brands
    if (split(id) && isMap(brands)) for (const b of Object.values(brands)) add(id, b)
  }
  if (index.size || Object.keys(exGym ?? {}).some(split)) {
    for (const w of (workouts ?? []) as ({ entries?: ({ id: string; brand?: unknown } | null)[] } | null)[])
      for (const en of w?.entries ?? []) if (en && split(en.id)) add(en.id, en.brand)
  }
  return index
}

/** Map(exId -> [brand, ...]) for the exercises kept per gym: the brands set now and the ones logged. */
export function brandIndex(S: BrandState | null | undefined): Map<string, string[]> {
  const exGym = isMap(S?.exGym) ? S.exGym : null
  const workouts: unknown[] | null = Array.isArray(S?.workouts) ? (S.workouts as unknown[]) : null
  if (memo?.exGym === exGym && memo.workouts === workouts) return memo.index
  const index = buildIndex(exGym, workouts)
  memo = { exGym, workouts, index }
  return index
}

/** The exercises of `list` that `q` reaches through a brand: Set of ids. */
export function brandHits(
  list: readonly (Exercise | null | undefined)[] | null | undefined,
  S: BrandState | null | undefined,
  q: string
): Set<string> {
  const out = new Set<string>()
  const whole = brandKey(q)
  if (whole.length < 2) return out
  const index = brandIndex(S)
  if (!index.size) return out
  const words = textOf(q).trim().split(/\s+/).filter(Boolean)
  for (const ex of list ?? []) {
    const brands = ex ? index.get(ex.id) : undefined
    if (!ex || !brands) continue
    for (const brand of brands) {
      const b = brandKey(brand)
      if (b.includes(whole)) {
        out.add(ex.id)
        break
      }
      // Some words name the brand, the others the exercise.
      const rest = words.filter(w => brandKey(w).length < 2 || !b.includes(brandKey(w)))
      if (rest.length === words.length) continue
      if (!rest.length || searchExercises([ex], rest.join(' ')).length) {
        out.add(ex.id)
        break
      }
    }
  }
  return out
}

/** What the search found, with the brand hits of `list` first and each exercise once. */
export function searchWithBrands<E extends Exercise>(list: E[], S: BrandState | null | undefined, q: string): E[] {
  const found = searchExercises(list, q)
  const hits = brandHits(list, S, q)
  if (!hits.size) return found
  return [...(list ?? []).filter(e => hits.has(e.id)), ...found.filter(e => !hits.has(e.id))]
}
