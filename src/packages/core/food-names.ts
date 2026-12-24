// A person's own names for a food: "chickpeas" for a can that only says "pois chiches"
// (docs/design/FOOD_DETAILS.md). The food keeps its real name; these are what it is found by as well. One
// rule for the server's search, the lines of a recipe or a meal, and what the app finds on the phone.

export const NAMES_PER_FOOD = 8
export const NAME_LENGTH = 60

/** Connecting words, which never have to match: "petto di pollo", "flocons d'avoine", "milk of ...". */
export const CONNECTING = new Set(
  (
    'of the and with a an de di da do du des del della dei d la le les el il lo et e y con avec com mit und der die ' +
    'das von'
  ).split(' ')
)

/** "eggs" finds "Egg, whole", "potatoes" "Potato, baked". */
export const singular = (w: string): string =>
  w.endsWith('oes') && w.length > 5 ? w.slice(0, -2) : /[^su]s$/.test(w) && w.length > 3 ? w.slice(0, -1) : w

/** A name as it is compared: capitals, accents and punctuation tell nothing apart. In any script. */
export const nameKey = (s: string): string =>
  s
    .normalize('NFKD')
    .replaceAll(/[\u0300-\u036F]/g, '')
    .toLowerCase()
    .replaceAll('ß', 'ss')
    .replaceAll('đ', 'd')
    .replaceAll('ø', 'o')
    .replaceAll('ł', 'l')
    .replaceAll('œ', 'oe')
    .replaceAll('æ', 'ae')
    .replaceAll(/['’]s\b/g, 's')
    .replaceAll(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()

/** A word as two are compared: "cherries" is "cherry", and "cookies" "cookie". Not for the catalogue's own text. */
const alike = (w: string): string => {
  const one = singular(w)
  return one.length > 3 && one.endsWith('ie') ? one.slice(0, -2) + 'y' : one
}

/** The words that have to match. */
function wordsOf(s: string): string[] {
  const all = nameKey(s).split(' ').filter(Boolean)
  const content = all.filter(w => !CONNECTING.has(w))
  return content.length ? content : all
}

/** Names as they are kept: trimmed, and one that differs only in capitals or accents once. */
export function tidyNames(names: readonly string[]): string[] {
  const by = new Map<string, string>()
  for (const n of names) {
    const name = n.trim().replaceAll(/\s+/g, ' ')
    const key = nameKey(name)
    if (key && !by.has(key)) by.set(key, name)
  }
  return [...by.values()]
}

export interface Called {
  /** the name, as the person wrote it */
  name: string
  /** the whole name was said, not only some of its words or their beginning */
  said: boolean
  /** which of several goes first: the more words of a name were said, the higher */
  rank: number
  /** the words that are not in the name, which something else of the food has to have */
  rest: string[]
}

/**
 * Which of a food's own names a search says, if any. "chickpeas" says the name "Chickpeas", and so does "big
 * chickpeas" if the food itself is big (`rest`). "chick" is only like it: found, since somebody is typing.
 * `line`: all that was written, where `q` is what is left of it without amounts and words like "fresh".
 */
export function calledBy(names: readonly string[], q: string, line = q): Called | null {
  const asked = wordsOf(q)
  const written = new Set([...asked, ...wordsOf(line)].map(alike))
  if (!asked.length) return null
  let best: Called | null = null
  for (const name of names) {
    const own = wordsOf(name)
    if (!own.length) continue
    const said = own.every(w => written.has(alike(w)))
    if (!said && !asked.every(w => own.some(o => o.startsWith(w) || alike(o).startsWith(alike(w))))) continue
    const found = {
      name,
      said,
      rank: said ? own.length + 1 : 1,
      rest: said ? asked.filter(w => !own.some(o => alike(o) === alike(w))) : []
    }
    if (!best || found.rank > best.rank) best = found
  }
  return best
}

/** Whether the food's own words have what its name left over. */
export const hasRest = ({ rest }: Called, text: string): boolean => {
  if (!rest.length) return true
  const key = nameKey(text)
  return rest.every(w => key.includes(singular(w)))
}
