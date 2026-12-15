import { scriptRegExp } from './scripts'

// Han is active, so a product with a Chinese name is found by it; kana and Hangul are only declared
// in scripts.ts (docs/design/FOOD_SEARCH_SCRIPTS.md).
const DROP = scriptRegExp(['han'])

/** Lowercase, strip accents and punctuation, collapse whitespace, keep Han: the form stored in search_text. */
export function searchKey(...parts: (string | null | undefined)[]): string {
  return parts
    .filter(Boolean)
    .join(' ')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    // đ has no accent to strip under NFD, so it would be dropped as punctuation ("đậu" -> " au")
    .replace(/đ/g, 'd')
    // CJK names carry no separators, so dropping Han left the key empty and gave every Chinese name
    // the same (useless) key. Keep all of Han, including the astral extensions, not only the BMP.
    .replace(DROP, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// words that say nothing about which food it is
const FILLER = new Set(['and', 'or', 'with', 'the', 'of', 'in', 'a', 'nfs', 'fluid', 'fresh'])

/** One key for the same food named by several sources: word order, plurals and filler don't count. */
export function sameFoodKey(name: string, brand: string | null | undefined): string {
  const words = searchKey(brand, name)
    .split(/[ ,]+/)
    .filter((w) => w && !FILLER.has(w))
    .map((w) => (/(?:[^aeiou]oes|[sx]es|[cs]hes)$/.test(w) ? w.slice(0, -2) : /[^aeious]ies$/.test(w) ? `${w.slice(0, -3)}y` : /[^siu]s$/.test(w) ? w.slice(0, -1) : w))
  return [...new Set(words)].sort().join(' ')
}

/** Name + brand key for duplicate detection: punctuation-free, word-sorted. */
export function dedupeKey(name: string, brand: string | null | undefined): string {
  return searchKey(brand, name).split(' ').filter(Boolean).sort().join(' ')
}
