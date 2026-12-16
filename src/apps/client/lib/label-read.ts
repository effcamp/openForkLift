// A photo of a food or supplement label read into the form's values: the text (lib/ocr.ts), then what
// it says (lib/label-parse.ts, lib/supplement-parse.ts). When the table is a small part of the photo it is read again by itself,
// because the finder looks at a smaller copy of the picture, where small print is lost.
import { parseLabel, type LabelReading } from './label-parse.ts'
import { parseSupplement, type SupplementReading } from './supplement-parse.ts'
import { readText, type OcrModels, type Picture, type TextBox } from './ocr.ts'

/** A table shorter than this part of the photo gets a second, closer look. */
const SMALL = 0.6
const TABLE_WORDS =
  /nutri|calor|lipid|\bfat\b|satur|carbo|glucid|fib(re|er)|sug|sucr|prot|chol|sodium|potas|calcium|iron/i
/** A supplement's lines: any with an amount, and its headings. */
const SUPPLEMENT_WORDS = /supplement|medicinal|serving|vitamin|\d\s*(mg|mcg|µg|ug|iu|ui|g)\b/i

/** The part of the picture the table's lines are in, with some room around it. */
export function tableArea(
  boxes: readonly TextBox[],
  p: { width: number; height: number },
  words = TABLE_WORDS
): { x: number; y: number; width: number; height: number } | null {
  const points = boxes.filter(b => words.test(b.text)).flatMap(b => b.quad)
  if (points.length < 3 * 4) return null
  const xs = points.map(q => q[0])
  const ys = points.map(q => q[1])
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  // the amounts may be off to the right of the names, and the serving size above them
  const room = Math.max(x1 - x0, y1 - y0) * 0.2
  const x = Math.max(0, Math.floor(x0 - room))
  const y = Math.max(0, Math.floor(y0 - room))
  return {
    x,
    y,
    width: Math.min(p.width, Math.ceil(x1 + room * 2)) - x,
    height: Math.min(p.height, Math.ceil(y1 + room)) - y
  }
}

function cut(p: Picture, a: { x: number; y: number; width: number; height: number }): Picture {
  const data = new Uint8ClampedArray(a.width * a.height * 4)
  for (let row = 0; row < a.height; row++) {
    const from = ((a.y + row) * p.width + a.x) * 4
    data.set(p.data.subarray(from, from + a.width * 4), row * a.width * 4)
  }
  return { data, width: a.width, height: a.height }
}

/** How good a reading is: what was read, less what is doubtful, and the serving it is for. */
const worth = (r: LabelReading | null) =>
  r ? Object.keys(r.values).length - r.check.length / 2 + (r.serving ? 1 : 0) : -1

/** Reads a photo's text with `parse`, and once more from closer up when that says more. */
async function readWith<R>(
  p: Picture,
  models: OcrModels,
  parse: (boxes: readonly TextBox[]) => R | null,
  worth: (r: R | null) => number,
  words: RegExp
): Promise<R | null> {
  const boxes = await readText(p, models)
  const whole = parse(boxes)
  const area = tableArea(boxes, p, words)
  if (!area || Math.max(area.width, area.height) > Math.max(p.width, p.height) * SMALL) return whole
  const closer = parse(await readText(cut(p, area), models))
  return worth(closer) >= worth(whole) ? closer : whole
}

/** Reads a label. Null when no nutrition table was found in the photo. */
export const readLabel = (p: Picture, models: OcrModels): Promise<LabelReading | null> =>
  readWith(p, models, parseLabel, worth, TABLE_WORDS)

/** Reads a supplement's label. Null when no ingredient with an amount was found in the photo. */
export const readSupplement = (p: Picture, models: OcrModels): Promise<SupplementReading | null> =>
  readWith(p, models, parseSupplement, r => (r ? r.lines.length + (r.serving ? 1 : 0) : -1), SUPPLEMENT_WORDS)
