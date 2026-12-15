// What a number field reads from what was typed or pasted into it. It shows its number with a point,
// as the text beside it does (core/format.ts fmtNum), hands its owner a plain JavaScript number and
// keeps its draft while typing in the same form ("72.5").
import { textOf } from '@forklift/core/text'

/**
 * What was typed or pasted into a number field, as a canonical string: digits and at most
 * one ".", or "" for nothing. A trailing separator survives ("33." while the 5 is still coming).
 *
 * Typing (`bulk` false): "," and "." both mean the decimal separator, since a phone's decimal pad
 * follows the device region and may offer only a comma. The first one counts, a second is dropped
 * as it is typed.
 *
 * A paste or anything else that arrives in one go (`bulk` true) may carry thousands separators:
 *   "1.234,5" and "1,234.5"  the last separator is the decimal one, the others group  -> 1234.5
 *   "1.234.567", "1,234,567" one kind repeated in threes groups                       -> 1234567
 *   "1,234"                  a comma in front of exactly three digits groups          -> 1234
 * Anything else with one separator is a decimal ("72,5" is 72.5). Spaces and apostrophes only ever
 * group and are dropped.
 */
export function canonicalNumber(raw: unknown, { bulk = false }: { bulk?: boolean } = {}): string {
  let s = textOf(raw ?? '').replace(/[^0-9.,]/g, '')
  if (bulk) {
    const dots = s.split('.').length - 1
    const commas = s.split(',').length - 1
    if (dots && commas) {
      const last = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','))
      s = s.slice(0, last).replace(/[.,]/g, '') + '.' + s.slice(last + 1)
    } else if (dots + commas > 1) {
      if (/^\d{1,3}([.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, '')
    } else if (/^[1-9]\d{0,2},\d{3}$/.test(s)) s = s.replace(',', '')
  }
  s = s.replace(/,/g, '.')
  const i = s.indexOf('.')
  if (i !== -1) s = s.slice(0, i + 1) + s.slice(i + 1).replace(/\./g, '')
  return s
}
