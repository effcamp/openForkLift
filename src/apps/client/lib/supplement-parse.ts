// The text of a photographed supplement label (lib/ocr.ts) as lines for the supplement form: a US
// "Supplement Facts" table, or the running text of a Canadian label ("Medicinal ingredients (per
// capsule): Vitamin D3 … 25 mcg"). It only gives names and amounts it read; what each one is comes
// from its name (lib/supplements.ts), and nothing is filled in.
import { num, place, rightOf, slopeOf, type Placed } from './label-parse.ts'
import type { TextBox } from './ocr.ts'

// oxlint-disable typescript/no-non-null-assertion -- groups a pattern always has

export interface SupplementLine {
  name: string
  amount: number
  unit: 'g' | 'mg' | 'µg' | 'IU' | 'kcal'
}
export interface SupplementReading {
  lines: SupplementLine[]
  /** "2 capsules", "1 scoop (5 g)". Null when the label's serving was not readable. */
  serving: { quantity: number; unit: string; weightG: number | null } | null
}

const UNITS: Record<string, SupplementLine['unit']> = {
  g: 'g',
  mg: 'mg',
  mcg: 'µg',
  mcq: 'µg', // a misread mcg
  ug: 'µg',
  µg: 'µg',
  iu: 'IU',
  ui: 'IU',
  kcal: 'kcal'
}
const AMOUNT = /(\d[\d.,]*)\s*(mcg|mcq|µg|ug|mg|kcal|iu|ui|g)(?![a-z])/gi
/** What ends the list of amounts. */
const END = /^\W*(other ingredients|non-?medicinal|ingr[ée]dients non|directions|warnings?|mode d)/i
/** Lines with a number that is no ingredient. */
const NOT_ONE = /calorie diet|daily value|valeur quotidienne|^\W*(net|poids|total weight|keep|store|npn|din|lot|exp)\b/i

const SERVING_WORDS: [RegExp, string][] = [
  [/caps?ules?|g[ée]lules?|v-?caps/i, 'capsule'],
  [/softgels?/i, 'softgel'],
  [/tablets?|caplets?|comprim[ée]s?/i, 'tablet'],
  [/scoops?|mesures?/i, 'scoop'],
  [/gumm(?:y|ies)/i, 'gummy']
]

/** What is left as a "name" of a line that only says the serving: "per2 scoops (8.6 g)", "per (5 g)" (#363). */
const ONLY_SERVING =
  /^(?:(?:serving(?: size)?|portion|per|pour|par|each|chaque|about|approx\w*|environ)[\W\d]*)*(?:v-?caps|caps?ules?|g[ée]lules?|softgels?|tablets?|caplets?|comprim[ée]s?|(?:level )?scoops?|mesures?|gumm(?:y|ies))?$/i

function servingIn(text: string): SupplementReading['serving'] {
  const start = /(serving size|size|portion|per|each|chaque|par)(?![a-z])\W*(.*)$/i.exec(text)
  if (!start || /servings? per/i.test(text)) return null
  const rest = start[2]!
  const weight = /(\d+(?:[.,]\d+)?)\s*g(?![a-z])/i.exec(rest)
  const weightG = weight ? num(weight[1]!) : null
  const word = SERVING_WORDS.map(([re, unit]) => ({ unit, at: re.exec(rest)?.index ?? -1 }))
    .filter(w => w.at >= 0 && w.at < 40)
    .sort((a, b) => a.at - b.at)[0]
  if (word) {
    const n = /(\d+(?:[.,]\d+)?)/.exec(rest.slice(0, word.at))
    return { quantity: n ? num(n[1]!) : 1, unit: word.unit, weightG }
  }
  if (!/size|portion/i.test(start[1]!)) return null
  const ml = /(\d+(?:[.,]\d+)?)\s*ml(?![a-z])/i.exec(rest)
  if (ml) return { quantity: num(ml[1]!), unit: 'ml', weightG: null }
  return weightG ? { quantity: weightG, unit: 'g', weightG } : null
}

/** The name in the text before an amount: without what belongs to the amount before it. */
function nameOf(text: string): string {
  let s = text
    .replace(/^.*(?:ingredients?|ingr[ée]dients?|contains?|contient)[^:]*:/i, '')
    .replace(/^[^\p{L}]*(?:(?:rae|dfe|ne|at)\b)?[^\p{L}]*/iu, '')
  // "Protein / Protéines": the first language will do
  s = s.split(/\s\/\s/)[0]!.replace(/(?:less than|moins de|<)\s*$/i, '')
  const open = s.lastIndexOf('(')
  if (open > s.lastIndexOf(')')) s = s.slice(0, open)
  return s
    .replace(/[\s.,:;·•*†‡|_-]+$/u, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The boxes as lines of text, top to bottom, each read from the left. */
function rows(boxes: readonly TextBox[]): string[] {
  const all = boxes.map(place)
  const slope = slopeOf(all)
  const down = (b: Placed) => b.left[1] - b.left[0] * slope
  const todo = new Set(all.sort((a, b) => down(a) - down(b)))
  const out: { y: number; text: string }[] = []
  for (const b of all) {
    // one with something to its left is read with that
    if (!todo.has(b) || [...todo].some(o => o !== b && rightOf(o, all, slope).includes(b))) continue
    const line = [b, ...rightOf(b, all, slope).filter(o => todo.has(o))]
    line.forEach(o => todo.delete(o))
    out.push({ y: down(b), text: line.map(o => o.text).join(' ') })
  }
  return out.sort((a, b) => a.y - b.y).map(l => l.text.normalize('NFC'))
}

// Each "name amount unit" of a line into `lines`; where the last one ended (0 for none).
function amountsIn(text: string, lines: SupplementLine[]): number {
  let from = 0
  for (const m of text.matchAll(AMOUNT)) {
    const name = nameOf(text.slice(from, m.index))
    from = m.index + m[0].length
    const amount = num(m[1]!.replace(/[.,]$/, ''))
    const unit = UNITS[m[2]!.toLowerCase()]
    if (!unit || !Number.isFinite(amount) || (name && ONLY_SERVING.test(name))) continue
    if (name.length > 1) lines.push({ name, amount, unit })
    else {
      // the same amount said twice, "1000 IU (25 mcg)": the weight is the exact one
      const last = lines.at(-1)
      if (last?.unit === 'IU' && unit !== 'IU') Object.assign(last, { amount, unit })
    }
  }
  return from
}

/** Reads a supplement label's text. Null when no ingredient with an amount is in it. */
export function parseSupplement(boxes: readonly TextBox[]): SupplementReading | null {
  const lines: SupplementLine[] = []
  let serving: SupplementReading['serving'] = null
  let before = '' // a name whose brackets go on in the next line
  for (const raw of rows(boxes)) {
    if (END.test(raw)) {
      if (lines.length) break
      continue
    }
    const size = lines.length ? null : servingIn(raw)
    serving ??= size
    if (/serving size|servings? per/i.test(raw) || NOT_ONE.test(raw)) continue
    // a lone "O" before a unit is a zero
    const text = (before + raw).replace(/(^|\s)O(?=\s*(?:mc?g|g)\b)/g, '$10')
    before = ''
    const calories = /^\W*calories\D{0,12}(\d+)/i.exec(text)
    if (calories) {
      lines.push({ name: 'Calories', amount: Number(calories[1]), unit: 'kcal' })
      continue
    }
    const from = amountsIn(text, lines)
    if (!from && text.lastIndexOf('(') > text.lastIndexOf(')')) before = text + ' '
  }
  return lines.length ? { lines, serving } : null
}
