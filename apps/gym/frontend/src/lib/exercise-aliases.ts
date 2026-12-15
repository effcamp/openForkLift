const MAX_ALIASES = 20
const MAX_LENGTH = 80
/** Exercise id → its other names (S.exAliases), or the one other name it is shown by (S.exShownName). */
// Control characters, which a typed or imported text has no use for.
// oxlint-disable-next-line no-control-regex -- they are what it takes out
const CONTROL = /[\u0000-\u001f\u007f]/g

export type AliasMap = Record<string, unknown>
let overrides: AliasMap = {}

export function normalizeAliases(value: unknown): string[] {
  const values: unknown[] = typeof value === 'string' ? value.split(/[,\n]/) : Array.isArray(value) ? value : []
  const seen = new Set<string>()
  return values
    .filter(v => typeof v === 'string')
    .map(v => v.replace(CONTROL, ' ').trim().slice(0, MAX_LENGTH))
    .filter(v => {
      const key = v.toLocaleLowerCase()
      if (!v || seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, MAX_ALIASES)
}

let shown: AliasMap = {}
const asMap = (m: unknown): AliasMap => (m && typeof m === 'object' && !Array.isArray(m) ? (m as AliasMap) : {})

/** What these helpers read of an exercise. */
interface Aliased {
  id?: string
  aliases?: unknown
}

// Register every adopted/restored state, including an empty map when switching profiles. The
// second map is S.exShownName (#903): the other name an exercise is shown by.
export const registerExerciseAliases = (map: unknown, shownMap: unknown): void => {
  overrides = asMap(map)
  shown = asMap(shownMap)
}
export const aliasSnapshot = (): AliasMap => overrides
export const exerciseAliases = (
  ex: Aliased | null | undefined,
  map: AliasMap | null | undefined = overrides
): string[] => {
  const id = ex?.id
  return normalizeAliases(map && id !== undefined && Object.hasOwn(map, id) ? map[id] : ex?.aliases)
}

/**
 * The other name this exercise is shown by everywhere (#903), as it was typed, or null for its own
 * name. S.exShownName[exId] holds the pick; it only counts while that name is still one of the
 * exercise's other names, so taking the name off the list brings the catalogue title back.
 */
export function shownNameOf(
  ex: Aliased | null | undefined,
  map: unknown = shown,
  aliasMap: AliasMap = overrides
): string | null {
  const pick = ex?.id === undefined ? undefined : asMap(map)[ex.id]
  if (typeof pick !== 'string' || !pick.trim()) return null
  const key = pick.trim().toLocaleLowerCase()
  return exerciseAliases(ex, aliasMap).find(a => a.toLocaleLowerCase() === key) || null
}
export const shownNameSnapshot = (): AliasMap => shown
