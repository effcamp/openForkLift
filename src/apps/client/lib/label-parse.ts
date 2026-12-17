// The text of a photographed Nutrition Facts table (lib/ocr.ts) turned into the food form's values.
// Canadian (English, French, both) and US tables. It only says what it read: a line it could not
// read is left out, never guessed as zero, and a number that looks wrong is kept and marked for
// the person to check.
import type { LabelKey } from './own-food.ts'
import type { Quad, TextBox } from './ocr.ts'

// oxlint-disable typescript/no-non-null-assertion -- groups a pattern always has, cells within a table

export interface LabelReading {
  values: Partial<Record<LabelKey, number>>
  /** Read, but worth a look: an unclear letter, or numbers that do not add up. */
  check: (LabelKey | 'serving')[]
  /** What the values are for: "1 tbsp", 15 g. Null when the table's serving size was not readable. */
  serving: { label: string; size: number; unit: 'g' | 'ml' } | null
  /** The table has a second column (per container, as prepared); the first one was read. */
  columns: boolean
}

type Meaning = LabelKey | 'other' | 'added' | 'stop'

// Words a table uses, without accents. `other`: lines the form has no place for, named so their
// amounts are not taken for their neighbour's.
const WORDS: Record<string, Meaning> = {
  calories: 'energy',
  fat: 'fat',
  lipides: 'fat',
  saturated: 'saturated_fat',
  sat: 'saturated_fat',
  satures: 'saturated_fat',
  trans: 'trans_fat',
  carbohydrate: 'carbohydrate',
  carb: 'carbohydrate',
  glucides: 'carbohydrate',
  fibre: 'fibre',
  fibres: 'fibre',
  fiber: 'fibre',
  sugars: 'sugars',
  sucres: 'sugars',
  protein: 'protein',
  proteines: 'protein',
  cholesterol: 'cholesterol',
  cholest: 'cholesterol',
  sodium: 'sodium',
  potassium: 'potassium',
  potas: 'potassium',
  calcium: 'calcium',
  iron: 'iron',
  fer: 'iron',
  polyunsaturated: 'other',
  polyinsatures: 'other',
  monounsaturated: 'other',
  monoinsatures: 'other',
  omega: 'other',
  vitamin: 'other',
  vitamine: 'other',
  thiamine: 'other',
  riboflavin: 'other',
  niacin: 'other',
  folate: 'other',
  phosphorus: 'other',
  magnesium: 'other',
  zinc: 'other',
  starch: 'other',
  amidon: 'other',
  alcohol: 'other',
  alcools: 'other',
  soluble: 'other',
  insoluble: 'other',
  includes: 'added',
  incl: 'added',
  added: 'added',
  ajoutes: 'added',
  // "Not a significant source of …", "Source négligeable de …": those are unknown, not zero
  source: 'stop',
  ingredients: 'stop'
}
const UNIT: Partial<Record<Meaning, 'g' | 'mg'>> = {
  fat: 'g',
  saturated_fat: 'g',
  trans_fat: 'g',
  carbohydrate: 'g',
  fibre: 'g',
  sugars: 'g',
  protein: 'g',
  cholesterol: 'mg',
  sodium: 'mg',
  potassium: 'mg',
  calcium: 'mg',
  iron: 'mg'
}

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    // a lone "o" before a unit is a zero, a lone "l" or "i" a one
    .replace(/(^|[^a-z0-9.,])[oq](?=\s*(m?c?g|%)(?![a-z]))/g, '$10')
    .replace(/(^|[^a-z0-9.,])[li|](?=\s*m?g(?![a-z]))/g, '$11')
    .replace(/(\d)[o](?=\s*(m?g|%)(?![a-z]))/g, '$10')

/** How many letters to change to turn one word into the other, up to `max`. */
function apart(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++)
      next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)))
    row = next
  }
  return row[b.length]!
}

/** What a word of the table means, allowing a letter or two misread in a long one. */
function meaning(word: string): Meaning | null {
  const exact = WORDS[word]
  if (exact) return exact
  if (word.length < 4) return null
  const max = word.length >= 7 ? 2 : 1
  let best: Meaning | null = null
  let gap = max + 1
  for (const [w, m] of Object.entries(WORDS)) {
    if (w.length < 5) continue
    const d = apart(word, w, max)
    if (d < gap) [best, gap] = [m, d]
  }
  return best
}

/** "1,5" is one and a half, "1,200" twelve hundred. */
export const num = (s: string) => Number(/^[1-9]\d{0,2},\d{3}$/.test(s) ? s.replace(',', '') : s.replace(',', '.'))

// A word, or a number with what follows it ("1.5 g", "< 1 g", "65mg", "8 %", "0").
const TOKEN = /(?:(<|less than |moins de )\s*)?(\d+(?:[.,]\d+)?)\s*(mcg|ug|µg|mg|g|%)?(?![a-z0-9])|([a-z]{2,})/g

interface Found {
  key: LabelKey
  value: number
  unsure: boolean
}
interface Scan {
  found: Found[]
  /** The nutrient named last, still without its amount: it may be in the box to the right. */
  open: LabelKey | null
}

// The amount that follows a nutrient's name, or null when it is not one to keep.
function amountFor(now: Exclude<Meaning, 'stop'>, m: RegExpMatchArray): Found | null {
  const raw = m[2]!
  const unit = m[3]
  if (now === 'added' || now === 'other') return null
  if (now === 'energy') return unit ? null : { key: now, value: num(raw), unsure: false }
  const want = UNIT[now]
  // less than 1 g is somewhere between: half of it, to be looked at
  if (unit === want || (num(raw) === 0 && unit === 'g'))
    return { key: now, value: m[1] ? num(raw) / 2 : num(raw), unsure: !!m[1] }
  // without a unit, "39" or "38" is most likely "3g" with its g misread
  if (!unit) return { key: now, value: num(want === 'g' ? raw.replace(/(\d)[89]$/, '$1') : raw), unsure: true }
  return null
}

/** Goes through a piece of text, giving each nutrient the first amount after its name. */
function scan(text: string, from: LabelKey | null = null): Scan {
  const found: Found[] = []
  let now: Exclude<Meaning, 'stop'> | null = from
  let named = false // the last thing read was a name, so the next name may belong to it
  for (const m of plain(text).matchAll(TOKEN)) {
    const word = m[4]
    if (word) {
      const is = meaning(word)
      if (!is) continue
      if (is === 'stop') return { found, open: null }
      // "Saturated Fat", "Added Sugars", "Soluble Fibre", "Fat / Lipides": the first name says which
      if (!(named && now && now !== 'energy' && (is === 'fat' || now === 'added' || now === 'other'))) now = is
      named = true
      continue
    }
    named = false
    if (!now) continue
    const f = amountFor(now, m)
    if (f) found.push(f)
    now = null
  }
  return { found, open: now && now !== 'added' && now !== 'other' ? now : null }
}

export interface Placed {
  text: string
  /** middle of the left and right edges, and the letters' height */
  left: [number, number]
  right: [number, number]
  h: number
}
const mid = (a: Quad[number], b: Quad[number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
export const place = (b: TextBox): Placed => ({
  text: b.text,
  left: mid(b.quad[0], b.quad[3]),
  right: mid(b.quad[1], b.quad[2]),
  h: Math.hypot(b.quad[0][0] - b.quad[3][0], b.quad[0][1] - b.quad[3][1])
})

/** The boxes on the same line to the right of one, nearest first, following the line's own slope. */
export function rightOf(b: Placed, all: readonly Placed[], slope: number): Placed[] {
  return all
    .filter(o => {
      const dx = o.left[0] - b.right[0]
      if (o === b || dx < -b.h / 2) return false
      const y = b.right[1] + dx * slope
      return Math.abs(o.left[1] - y) < Math.max(b.h, o.h) * 0.5
    })
    .sort((p, q) => p.left[0] - q.left[0])
}

/** How much the table's lines slope, from its wider boxes. */
export function slopeOf(all: readonly Placed[]): number {
  const s = all
    .filter(b => b.right[0] - b.left[0] > b.h * 4)
    .map(b => (b.right[1] - b.left[1]) / (b.right[0] - b.left[0]))
    .sort((a, b) => a - b)
  return s[s.length >> 1] ?? 0
}

interface Serving {
  box?: Placed
  label: string
  size: number
  unit: 'g' | 'ml'
  /** how good a source it is, best first: English, French, only "(15 g)", a misread unit */
  rank: 0 | 1 | 2 | 3
}

/** "Per 1 tbsp (15 g)", "pour 1 tasse (57 g)", "Serving size 2/3 cup (170g)", "1 bar (52g)". */
function servingsIn(text: string): Serving[] {
  const out: Serving[] = []
  // both languages may share a line: "Pour 2 tranches (80 g) / Per 2 slices (80 g)"
  for (const part of text.normalize('NFC').split(/\/\s*(?=(?:per|pour|par)(?![a-z]))/i)) {
    const start = /^\W*(?:(per|serving size|serv\. size:?|size)|(pour|par|portion))(?![a-z]):?\s*/i.exec(part)
    const rest = part.slice(start?.[0].length ?? 0)
    const m = start
      ? /\(?\s*(\d+(?:[.,]\d+)?)\s*(g|ml)(?![a-z])/i.exec(rest)
      : /\(\s*(\d+(?:[.,]\d+)?)\s*(g|ml)(?![a-z])/i.exec(rest)
    const garbled = m ? null : /\((\d+)[89]\)/.exec(rest) // "(559)" is "(55g)"
    const hit = m ?? garbled
    if (!hit || !(num(hit[1]!) > 0)) continue
    out.push({
      label: rest.slice(0, hit.index).split('(')[0]!.trim(),
      size: num(hit[1]!),
      unit: m?.[2]?.toLowerCase() === 'ml' ? 'ml' : 'g',
      rank: garbled ? 3 : start?.[1] ? 0 : start ? 1 : 2
    })
  }
  return out
}

/** The numbers that do not fit together. They stay as read; the form points at them. */
function oddOnes(v: LabelReading['values'], serving: LabelReading['serving']): LabelReading['check'] {
  const odd: LabelReading['check'] = []
  const { energy, fat, carbohydrate: carbs, protein } = v
  const part = (whole: LabelKey, parts: LabelKey[]) => {
    const w = v[whole]
    // each line is rounded by itself, so the parts may be a little over
    if (w !== undefined && parts.reduce((n, k) => n + (v[k] ?? 0), 0) > w + 1)
      odd.push(whole, ...parts.filter(k => v[k]))
  }
  part('fat', ['saturated_fat', 'trans_fat'])
  part('carbohydrate', ['fibre', 'sugars'])
  // tables round calories: to 5 up to 50, then to 10
  if (energy !== undefined && energy > 5 && energy % (energy > 50 ? 10 : 5)) odd.push('energy')
  if (energy !== undefined && fat !== undefined && carbs !== undefined && protein !== undefined) {
    const most = 4 * protein + 4 * carbs + 9 * fat
    const least = most - 4 * (v.fibre ?? 0)
    const slack = Math.max(20, energy * 0.2)
    if (energy > most + slack || energy < least - slack) odd.push('energy')
  }
  // more food in the serving than it weighs: the size was misread, or one of the three
  const heaviest = (fat ?? 0) + (carbs ?? 0) + (protein ?? 0)
  if (serving?.unit === 'g' && heaviest > serving.size + 2) odd.push('serving')
  return odd
}


// The serving size in box `b` (and the boxes to its right when it says "size" or starts with a
// number), if it beats the one found so far. Of two columns ("1 cup (72 g)", "1/2 cup (36 g)")
// the left one, whose amounts are read.
function servingAt(b: Placed, all: Placed[], slope: number, serving: Serving | null): Serving | null {
  const size = /\bsize$|^\W*\d/.test(b.text.trim().toLowerCase())
  for (const one of servingsIn(size ? [b, ...rightOf(b, all, slope)].map(o => o.text).join(' ') : b.text))
    if (
      !serving?.box ||
      one.rank < serving.rank ||
      (one.rank === serving.rank && b.right[0] < serving.box.left[0] && rightOf(b, all, slope).includes(serving.box))
    )
      serving = { ...one, box: b }
  return serving
}

// The boxes that may hold the amount of the nutrient named in `b`: those to its right that start
// with one, else the box just under it. A table set as running text breaks its lines anywhere:
// "Trans Fat" / "0g, Cholesterol 0mg".
function amountsAfter(b: Placed, all: Placed[], slope: number): Placed[] {
  const next = rightOf(b, all, slope).filter(o => /^\W*([\do<]|less than|moins de)/i.test(o.text))
  const under = all.find(
    o => o.left[1] > b.left[1] + b.h / 2 && o.left[1] < b.left[1] + b.h * 2 && Math.abs(o.left[0] - b.left[0]) < b.h * 2
  )
  if (!next.length && under && /^\W*[\doO][\d.]*\s?m?g\b/.test(under.text)) next.push(under)
  return next
}

/** Reads a table's text. Null when there is no table in it: no energy and fewer than three lines. */
export function parseLabel(boxes: readonly TextBox[]): LabelReading | null {
  const all = boxes.map(place)
  const slope = slopeOf(all)
  all.sort((a, b) => a.left[1] - a.left[0] * slope - (b.left[1] - b.left[0] * slope))

  let serving: Serving | null = null
  const got = new Map<LabelKey, Found>()
  const keep = (f: Found) => {
    const had = got.get(f.key)
    if (!had || (had.unsure && !f.unsure)) got.set(f.key, f)
  }
  let columns = false
  for (const b of all) {
    // the amounts come after the serving size, so nothing below the energy is one
    if (!got.has('energy')) serving = servingAt(b, all, slope, serving)
    if (/calories (a|par) (day|jour)/.test(plain(b.text))) continue
    // older US tables: "Calories 250 Calories from Fat 110"
    const s = scan(plain(b.text).replace(/calories (from|des)\D*\d*/, ''))
    s.found.forEach(keep)
    if (s.open) {
      const next = amountsAfter(b, all, slope)
      const r = next[0] && scan(next[0].text, s.open).found[0]
      if (r) keep(r)
      if (s.open === 'energy' && r && next.slice(1).some(o => /^\d+$/.test(o.text.trim()))) columns = true
    }
  }

  const values: LabelReading['values'] = {}
  for (const [k, f] of got) values[k] = f.value
  if (values.energy === undefined && got.size < 3) return null
  const unsure = [...got.values()].filter(f => f.unsure).map(f => f.key)
  const { rank = 0, box: _, ...size } = serving ?? {}
  return {
    values,
    check: [...new Set([...unsure, ...oddOnes(values, serving), ...(rank === 3 ? (['serving'] as const) : [])])],
    serving: 'size' in size ? size : null,
    columns
  }
}
