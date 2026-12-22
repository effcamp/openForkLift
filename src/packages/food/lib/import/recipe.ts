// Recipe pages: nearly every recipe site embeds a schema.org Recipe as JSON-LD for search engines.
// We read its name, yield and ingredient lines, then split each line into amount, unit and food.

export interface RecipeDraft {
  name: string
  servings: number | null
  ingredients: string[]
  url: string | null
}

function findRecipe(node: unknown): Record<string, unknown> | null {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const n of node) {
      const r = findRecipe(n)
      if (r) return r
    }
    return null
  }
  const o = node as Record<string, unknown>
  const type = o['@type']
  if (type === 'Recipe' || (Array.isArray(type) && type.includes('Recipe'))) return o
  return findRecipe(o['@graph']) ?? findRecipe(o.mainEntity) ?? null
}

const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#039;/g, "'").replace(/&nbsp;/g, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()

/** The schema.org Recipe in an HTML page, or null. */
export function recipeFromHtml(html: string, url: string | null = null): RecipeDraft | null {
  const blocks = html.match(/<script[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) ?? []
  for (const b of blocks) {
    const json = b.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, '')
    let data: unknown
    try {
      data = JSON.parse(json)
    } catch {
      continue
    }
    const r = findRecipe(data)
    if (!r) continue
    const ingredients = (Array.isArray(r.recipeIngredient) ? r.recipeIngredient : Array.isArray(r.ingredients) ? r.ingredients : []).filter((x): x is string => typeof x === 'string').map(decode).filter(Boolean).slice(0, 60)
    if (!ingredients.length) continue
    const y = Array.isArray(r.recipeYield) ? r.recipeYield[0] : r.recipeYield
    const servings = typeof y === 'number' ? y : typeof y === 'string' ? Number(/\d+/.exec(y)?.[0]) || null : null
    return { name: decode(String(r.name ?? '')).slice(0, 120) || 'Recipe', servings: servings && servings > 0 && servings <= 100 ? servings : null, ingredients, url }
  }
  return null
}

export interface ParsedLine {
  line: string
  amount: number | null
  /** our unit id (g, ml, cup, tbsp, ...) or null for a count ("3 eggs") */
  unit: string | null
  /** the word the count is in, when that is no measure: "can", "slice", "handful" */
  portion: string | null
  /** what to search for */
  food: string
}

const FRACTIONS: Record<string, number> = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875, '⅕': 0.2, '⅖': 0.4, '⅗': 0.6, '⅘': 0.8, '⅙': 1 / 6, '⅚': 5 / 6 }
const UNITS: [RegExp, string, number][] = [
  [/^(g|gr|grams?|gramm)$/i, 'g', 1],
  [/^(kg|kilograms?|kilogramm)$/i, 'g', 1000],
  [/^(mg)$/i, 'g', 0.001],
  [/^(ml|milliliters?|millilitres?)$/i, 'ml', 1],
  [/^(cl)$/i, 'ml', 10],
  [/^(dl)$/i, 'ml', 100],
  [/^(l|liters?|litres?|liter)$/i, 'ml', 1000],
  [/^(cups?|tassen?|c)$/i, 'cup', 1],
  [/^(tbsp|tbs|tablespoons?|el|essl(ö|oe)ffel?)\.?$/i, 'tbsp', 1],
  [/^(tsp|teaspoons?|tl|teel(ö|oe)ffel?)\.?$/i, 'tsp', 1],
  [/^(oz|ounces?)$/i, 'oz', 1],
  [/^(lbs?|pounds?)$/i, 'lb', 1],
  [/^floz$/i, 'fl_oz', 1], // "fl oz", put together in plainLine
]
// What a count can be in that is no measure. One of these in front of the food is not part of its name:
// "a handful of almonds" is almonds, and how much a handful is only the food or the person can say.
const CONTAINER = 'can|tin|jar|pack|packet|package|bottle|carton|box|bag|pouch|tub|block'
const PORTION = new RegExp(`^(?:(?:large|small|medium|big|heaped)\\s+)*(${CONTAINER}|handful|pinch|dash|slice|clove|scoop|piece|bunch|stick|glass|bowl)(?:e?s)?\\s+(?=\\S)`, 'i')
const IS_CONTAINER = new RegExp(`^(?:${CONTAINER})$`)
// A weight or a volume further on in the line: "can 400 g kidney beans", "pack 6 x 25 g biscuits", "can 14-16 oz beans"
const INNER = /(?:^|[\s/])(?:(\d+)\s*[x×]\s*)?(\d+(?:[.,]\d+)?)(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?\s*(kg|g|grams?|ml|cl|dl|l|oz|ounces?|floz|lbs?|pounds?)\.?(?:\s+(each))?(?=[\s/]|$)/gi
const MASS = ['g', 'oz', 'lb']
// Vietnamese: units are often two words ("thìa canh") and a count takes a classifier ("2 quả trứng",
// "1 tô phở"). The classifier is not part of the food's name, so it is dropped and the count stays a count.
const VI_UNITS: [RegExp, string][] = [
  [/^(?:thìa|muỗng)\s+(?:canh|to)\s+/i, 'tbsp'],
  [/^(?:thìa|muỗng)\s+(?:cà\s+phê|nhỏ|cafe)\s+/i, 'tsp'],
  [/^(?:cốc|ly)\s+/i, 'cup'],
]
// Only after a count, and not where the word starts a food's own name ("trái cây" fruit, "củ cải" radish,
// "củ sen" lotus root): "2 kg trái cây" keeps "trái cây", "2 quả trứng" becomes "trứng".
const VI_CLASSIFIER = /^(?:quả|trái(?!\s+cây)|cái|con|miếng|lát|củ(?!\s+(?:cải|sen|đậu|kiệu|hành|dền|năng|từ))|hộp|gói|lon|chai|tô|bát|chén|đĩa|suất|phần|cuốn|ổ|viên|bịch|nắm|khúc)\s+/i
// Chinese: the unit follows the number with no space between them ("200克鸡胸肉", "2汤匙橄榄油"), and a count
// takes a classifier ("2个鸡蛋") that is not part of the food's name. 两 is both a count word and a 50 g unit,
// which is why the number words are folded in before the unit is read.
const ZH_UNITS: [RegExp, string, number][] = [
  [/^\s*(?:千克|公斤)\s*/, 'g', 1000],
  [/^\s*(?:毫克)\s*/, 'g', 0.001],
  [/^\s*(?:克|公克)\s*/, 'g', 1],
  [/^\s*(?:毫升|c\.c\.|cc(?![a-z]))\s*/i, 'ml', 1],
  [/^\s*(?:分升)\s*/, 'ml', 100],
  [/^\s*(?:升|公升)\s*/, 'ml', 1000],
  [/^\s*(?:汤匙|湯匙|大匙|大勺)\s*/, 'tbsp', 1],
  [/^\s*(?:茶匙|小匙|小勺)\s*/, 'tsp', 1],
  [/^\s*(?:勺)\s*/, 'tbsp', 1],
  [/^\s*(?:杯)\s*/, 'cup', 1],
  [/^\s*(?:盎司)\s*/, 'oz', 1],
  [/^\s*(?:磅)\s*/, 'lb', 1],
  [/^\s*(?:斤)\s*/, 'g', 500],
  [/^\s*(?:两)\s*/, 'g', 50],
]
// 杯 is a unit and stays out of here; 两 is a unit too. Traditional (Taiwan) forms sit next to the
// Simplified ones; there 兩 is only the number two, never the old 50 g unit.
const ZH_CLASSIFIER = /^(?:个|個|只|隻|条|條|片|块|塊|根|颗|顆|粒|枚|把|碗|盘|盤|份|袋|包|瓶|罐|盒|串|头|頭|尾|张|張|朵|瓣|段|撮|支|扎)\s*/
const ZH_NUMBER: Record<string, string> = { 一: '1', 二: '2', 两: '2', 兩: '2', 三: '3', 四: '4', 五: '5', 六: '6', 七: '7', 八: '8', 九: '9', 十: '10', 半: '0.5' }
// 十二 is 12 and 三十 is 30: a ten with a digit word before or after it is one number
const ZH_COUNT = /^([一二两兩三四五六七八九]?十[一二三四五六七八九]?|一|二|两|兩|三|四|五|六|七|八|九|半)(?=(?:个|個|只|隻|条|條|片|块|塊|根|颗|顆|粒|枚|把|碗|盘|盤|份|袋|包|瓶|罐|盒|串|头|頭|尾|张|張|朵|瓣|段|撮|支|扎|杯|克|升|斤|两|公克|公斤|千克|毫克|毫升|分升|公升|汤匙|湯匙|大匙|大勺|茶匙|小匙|小勺|盎司|磅))/
function zhCount(w: string): string {
  const ten = w.indexOf('十')
  if (ten < 0) return ZH_NUMBER[w]
  return String((ten ? Number(ZH_NUMBER[w[0]]) : 1) * 10 + (w[ten + 1] ? Number(ZH_NUMBER[w[ten + 1]]) : 0))
}
// "一个半", "一杯半": the half after the classifier or unit adds to the count; 半熟蛋, 半糖, 半肥瘦肉 or
// 半脫脂牛奶 is a name
const ZH_HALF_AFTER = /^半(?!熟|糖|生|筋|成品|肥|瘦|脫|脱|乾|干|硬|軟|软|脂|透明)\s*/
const ZH_NOISE = /适量|適量|少许|少許|可选|可選|若干|少量|切碎|切丁|切丝|切絲|切片|去皮|去骨|去核|新鲜|新鮮|大号|大號|小号|小號|中号|中號|按口味|装饰用|裝飾用|备用|備用/g
// Number-prefixed dish names are names, not amounts: 三杯鸡 is a dish, not three cups of chicken.
// The prefix form also protects 三杯鸡翅 and keeps the tail amount in "三杯鸡 500克".
const ZH_DISH = /^(?:三杯鸡|三杯雞|三杯鸭|三杯鴨|三杯鱼|三杯魚|三杯豆腐|三杯杏鲍菇|三杯杏鮑菇)/
// A unit means the rest is the food: 200克包菜 keeps 包菜, even though 包 is also a classifier.
const ZH_NAME_PREFIX = /^(?:包菜|杯面|杯麵|碗面|碗麵|罐头|罐頭|盒饭|盒飯|袋装|袋裝|瓶装|瓶裝|罐装|罐裝)/
// A parenthetical that carries a quantity is kept (chicken (200 g)); a note such as （大） is dropped.
const QTY_IN_PARENS = /(?:\d|半|一|二|两|兩|三|四|五|六|七|八|九|十)\s*(?:千克|公斤|毫克|克|公克|毫升|分升|公升|升|汤匙|湯匙|大匙|大勺|茶匙|小匙|小勺|勺|杯|盎司|磅|斤|两|g|kg|mg|ml|cl|dl|l|oz|floz|lb|cups?|tbsp|tsp)/i
// Chinese recipes put the amount after the food too ("鸡胸肉 200克", "鸡蛋 2个").
const ZH_TAIL = /(?:约|約|大约|大約)?\s*(\d+(?:[.,]\d+)?)\s*(千克|公斤|毫克|克|公克|毫升|分升|公升|升|汤匙|湯匙|大匙|大勺|茶匙|小匙|小勺|勺|杯|盎司|磅|斤|两|c\.c\.|cc|g|kg|mg|ml|cl|dl|l|oz|lb|cups?|tbsp|tsp|个|個|只|隻|条|條|片|块|塊|根|颗|顆|粒|枚|把|碗|盘|盤|份|袋|包|瓶|罐|盒|串|头|頭|尾|张|張|朵|瓣|段|撮|支|扎)\s*(?:左右|上下)?\s*$/i
function unitInfo(word: string): { unit: string; factor: number } | null {
  for (const [re, unit, factor] of ZH_UNITS) if (re.test(word)) return { unit, factor }
  for (const [re, unit, factor] of UNITS) if (re.test(word)) return { unit, factor }
  return null
}
const NOISE = /\b(to taste|nach belieben|optional|for serving|zum servieren|finely|fein|chopped|gehackt|diced|gewürfelt|sliced|geschnitten|minced|fresh|frisch|large|gross|small|klein|medium|mittel|about|etwa|ca\.?|of)\b/gi

interface Parsing {
  s: string
  amount: number | null
  unit: string | null
}

// "1/2", "1 1/2", "1-1/2" and "1 and 1/2" as decimals, before a bracket's number can join the one in front of
// it. Not "80/20 beef": nothing is measured in twentieths.
function plainFractions(s: string): string {
  for (const [k, v] of Object.entries(FRACTIONS)) s = s.replace(new RegExp(`(\\d)\\s*${k}`), (_m, d) => String(Number(d) + v)).replace(k, String(v))
  return s.replace(/(?<![\d./,])(?:(\d{1,3})(?: ?- ?| and | & | ))?(\d{1,2})\/(\d{1,2})(?![\d/])/g, (m, whole: string | undefined, n: string, d: string) =>
    Number(n) > 0 && Number(n) < Number(d) && Number(d) <= 16 ? String(Number(whole ?? 0) + Number(n) / Number(d)) : m)
}

// The line with spacing, brackets, fractions and number words made plain, and notes dropped.
function plainLine(line: string): string {
  // whitespace folded first: a long run of it cannot make the patterns below backtrack for long
  let s = plainFractions(line.replace(/\s+/g, ' ').replace(/⁄/g, '/'))
    .replace(/\b(?:fl\.? ?oz\b|fluid ounces?\b)/gi, 'floz')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/\(([^)]*)\)/g, (_m, inner: string) => (QTY_IN_PARENS.test(inner) ? ` ${inner} ` : ' '))
    .replace(/,(\s.*)?$/, '') // "0,5 kg" keeps its decimal comma
    .trim()
    .replace(/^(?:约|約|大约|大約)\s*/, '')
  // "两个鸡蛋", "半杯牛奶": the count is a character, with no space after it
  if (!ZH_DISH.test(s)) s = s.replace(ZH_COUNT, (c) => `${zhCount(c)} `)
  // "a banana", "two eggs", "zwei Eier": number words count too
  const words = /^(a|an|one|ein|eine|einen|two|zwei|three|drei|four|vier|five|fünf|half|halbe?n?|un|une|deux|trois|uno|una|due|tre|dos|tres|três|um|uma|dois|duas|mezzo|mezza|medio|media|meio|meia|demi|demie|một|hai|nửa)\s+/i.exec(s)
  if (words) {
    const n: Record<string, number> = { a: 1, an: 1, one: 1, ein: 1, eine: 1, einen: 1, two: 2, zwei: 2, three: 3, drei: 3, four: 4, vier: 4, five: 5, fünf: 5, half: 0.5, halb: 0.5, halbe: 0.5, halben: 0.5, un: 1, une: 1, deux: 2, trois: 3, uno: 1, una: 1, due: 2, tre: 3, dos: 2, tres: 3, três: 3, um: 1, uma: 1, dois: 2, duas: 2, mezzo: 0.5, mezza: 0.5, medio: 0.5, media: 0.5, meio: 0.5, meia: 0.5, demi: 0.5, demie: 0.5, một: 1, hai: 2, nửa: 0.5 }
    s = `${n[words[1].toLowerCase()] ?? 1} ${s.slice(words[0].length)}`
  }
  return s
}

// The amount at the start of the line: "200", "1-2" or "3/4".
function leadingAmount(p: Parsing) {
  const m = /^(\d+(?:[.,]\d+)?)(?!\/)(?:\s*(?:-|–|to|bis)\s*\d+(?:[.,]\d+)?)?|^(\d+)\/(\d+)/.exec(p.s)
  if (!m) return
  p.amount = m[2] ? Number(m[2]) / Number(m[3]) : Number(m[1].replace(',', '.'))
  p.s = p.s.slice(m[0].length).trim().replace(/^(?:of )?(?:an?|the) (?=\S)/i, '') // "half a can", "1/2 of the onion"
}

// "鸡胸肉 200克", "鸡蛋 2个": the amount can follow the food too. True when it did.
function tailAmount(p: Parsing): boolean {
  // only the end of the line can hold a trailing amount: looking there keeps a long line linear
  const from = Math.max(0, p.s.length - 48)
  const t = ZH_TAIL.exec(p.s.slice(from))
  if (!t) return false
  p.amount = Number(t[1].replace(',', '.'))
  const info = unitInfo(t[2])
  if (info) {
    p.unit = info.unit
    p.amount *= info.factor
  }
  p.s = p.s.slice(0, from + t.index).trim()
  return true
}

// A Chinese unit or classifier after a counted amount, with "一个半"'s half added.
function zhUnit(p: Parsing & { amount: number }, tailUnit: boolean) {
  p.s = p.s.replace(VI_CLASSIFIER, '')
  let zhUnitUsed = tailUnit
  const namePrefix = ZH_NAME_PREFIX.test(p.s)
  if (!zhUnitUsed && !namePrefix) {
    const zhUnit = ZH_UNITS.find(([re]) => re.test(p.s))
    if (zhUnit) {
      p.unit = zhUnit[1]
      p.s = p.s.replace(zhUnit[0], '')
      if (ZH_HALF_AFTER.test(p.s)) {
        p.amount += 0.5
        p.s = p.s.replace(ZH_HALF_AFTER, '')
      }
      p.amount *= zhUnit[2]
      zhUnitUsed = true
    }
  }
  if (!zhUnitUsed && !namePrefix) {
    const counted = p.s.replace(ZH_CLASSIFIER, '')
    if (counted !== p.s && ZH_HALF_AFTER.test(counted)) {
      p.amount += 0.5
      p.s = counted.replace(ZH_HALF_AFTER, '')
    } else p.s = counted
  }
  p.s = p.s.replace(/^(?:左右|上下)\s*/, '')
}

// A unit glued to the number or the food ("200g", "2tbsp"), when none was found yet.
function gluedUnit(p: Parsing) {
  const glued = /^(\d+)?([a-zA-ZäöüÄÖÜ]+)\.?(?=[\s/]|[㐀-鿿豈-﫿]|$)\s*(.*)$/.exec(p.s)
  const word = glued ? glued[2] : ''
  const hit = p.unit ? undefined : UNITS.find(([re]) => re.test(word))
  if (hit && p.amount !== null && glued![3].trim()) {
    p.unit = hit[1]
    p.amount *= hit[2]
    p.s = glued![3]
  }
}

// "can 400 g kidney beans", "x 150 g salmon", "chicken breasts 300 g": the word the count is in, and a weight
// the line gives besides the count. Of a can, after an x or right after the count ("2 (6 oz) fillets") it is what
// each weighs; else what all of it does.
function portionAndWeight(p: Parsing & { amount: number }): string | null {
  const times = /^[x×*]\s*(?=\d)|^[x×]\s+/i
  let each = times.test(p.s)
  p.s = p.s.replace(times, '')
  if (/^\d/.test(p.s)) each = true
  let portion: string | null = null
  const word = () => {
    const m = p.unit ? null : PORTION.exec(p.s)
    if (!m) return
    portion = m[1].toLowerCase()
    p.s = p.s.slice(m[0].length)
  }
  word()
  let weight: { amount: number; unit: string } | null = null
  p.s = p.s.replace(INNER, (_m, times: string | undefined, n: string, u: string, says?: string) => {
    const info = unitInfo(u)
    if (says) each = true
    if (info) weight ??= { amount: Number(times ?? 1) * Number(n.replace(',', '.')) * info.factor, unit: info.unit }
    return ' '
  }).trim()
  word() // "2 400 g cans"
  const w = weight as { amount: number; unit: string } | null
  if (!w || (p.unit && (MASS.includes(p.unit) || !MASS.includes(w.unit)))) return portion
  if (!p.unit && (each || (portion && IS_CONTAINER.test(portion)))) w.amount *= p.amount
  p.amount = w.amount
  p.unit = w.unit
  return null
}

export function parseIngredientLine(line: string): ParsedLine {
  const p: Parsing = { s: plainLine(line), amount: null, unit: null }
  leadingAmount(p)
  const tailUnit = p.amount === null && tailAmount(p)
  const vi = p.amount !== null && !tailUnit ? VI_UNITS.find(([re]) => re.test(p.s)) : undefined
  if (vi) {
    p.unit = vi[1]
    p.s = p.s.replace(vi[0], '')
  }
  if (p.amount !== null) zhUnit(p as Parsing & { amount: number }, tailUnit)
  if (!/^\d/.test(p.s)) gluedUnit(p) // "2 150g fillets": the unit is not the 2's
  const portion = p.amount === null || tailUnit ? null : portionAndWeight(p as Parsing & { amount: number })
  const food = p.s.replace(NOISE, ' ').replace(ZH_NOISE, ' ').replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ').trim()
  const { amount, unit } = p
  return { line, amount: amount === null ? null : Math.round(amount * 100) / 100, unit, portion, food }
}
