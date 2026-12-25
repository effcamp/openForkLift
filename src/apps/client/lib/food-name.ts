// A catalogue food's name as the lists show it: "Chicken breast, grilled" for "Chicken, broiler or
// fryers, breast, skinless, boneless, meat only, cooked, grilled". Only for display: what is stored,
// searched, exported and written on the food's own sheet is the full name.
//
// What this person calls a food themselves (lib/food-names.ts) goes before all of that, as they wrote it.
//
// The rule: leave out what goes without saying (skinless, boneless, trimmed), keep what does not ("with
// skin"), and never lose whether it is raw or how it was cooked. Two foods of one list that would read
// the same get back what tells them apart.

import { t } from '@forklift/core/i18n'
import { ownName, realName, type Names } from './food-names.ts'

export interface Named {
  name: string
  brand?: string | null
  source: string
}
/** One with its food's id, by which this person's own name for it is found. */
export type NamedFood = Named & { id?: string | null | undefined }

/** What fits on two lines at 360 px. In a longer name the middle gives way to "…". */
const TWO_LINES = 46
/** For one that has to say more, to be told from another: rather a third line than two that look alike. */
const THREE_LINES = 66

const COOKED_BY =
  /^(roasted|grilled|broiled|pan-broiled|braised|boiled|fried|pan-fried|stir-fried|stewed|baked|steamed|simmered|microwaved|poached|scrambled|hard-boiled|barbecued)\b/i
/** Raw, cooked, dry, canned, ...: they change the numbers more than any other word, so they stay. */
const STATE =
  /\b(raw|(un|pre-?)?cooked|(un|re)?heated|(un)?prepared|dry|dried|dehydrated|frozen|canned|powder(ed)?|condensed|(un)?diluted|concentrate|reconstituted|cured|smoked|toasted|roasted|grilled|broiled|braised|boiled|fried|stewed|baked|steamed|simmered|microwaved|poached|scrambled|barbecued|ready-to-\w+)\b/i

/** Only the fat or the skin of the animal, or with it: "Turkey, roasted" would be another food. */
const FATTY =
  /^((skin and )?separable fat\b.*|(leaf|back|subcutaneous|intermuscular)? ?fat( only)?|(bone )?marrow|suet|skin( only| and breading)?|(with|no) (skin|coating))$/i

/** The shelf a food is filed under, when the words after it name the food: "Fish, salmon". */
const SHELF = /^(fish|crustaceans|mollusks|nuts|seeds|spices|game meat|grains|snacks|cereals( ready-to-eat)?)$/i
const MEAT = /^(chicken|turkey|duck|goose|beef|pork|lamb|veal|bison|deer|elk)$/i
/** What reads as one with the animal: "Beef chuck", not "Beef, chuck". */
const CUT =
  /^(breast|thigh|drumstick|wing|leg|back|neck|chuck|round|loin|short loin|tenderloin|rib|brisket|flank|plate|shank|foreshank|shoulder|sirloin|hip|rump|belly|spareribs|liver|heart|kidney|gizzard|dark meat|light meat|(top|bottom|eye|tip|outside|inside|rib|short|blade|arm|mock|shoulder|chuck|t-bone|porterhouse|under|sirloin|tenderloin|strip|cross|plate|flank|loin|country|back) ?[\w ()/-]*)$/i
const PRIMAL = /^(chuck|round|loin|short loin|rib|hip|sirloin|plate|flank|shoulder|leg|brisket|dark meat|light meat)$/i
/** After one of those, the cut itself, which says enough: "Beef, chuck, arm pot roast". */
const CUT_ITSELF =
  /\b(steaks?|roasts?|ribs?|shortribs|filets?|tenderloin|drumstick|thigh|wing|breast|tenders?|top round|bottom round|eye of round)\b/i

/** Goes without saying. */
const PLAIN = [
  /^broilers?( or fryers?)?$/,
  /^((boneless|skinless)( and (boneless|skinless))?|prepared skinless|meat only|skin not eaten|lip off)$/,
  /^(all grades|choice|select|prime)$/,
  /^trimmed to .*fat$/,
  /^\d+ ?mm\b.*trim\b.*$/,
  /^commercially prepared\b/,
  /^(retail parts|from whole bird|from raw|domesticated|imported|commercial|industrial|fluid|enriched|homogenized|pasteurized)$/,
  /^(fresh or frozen|year round average|all (commercial )?(varieties|types)|mixed (species|varieties))$/,
  /^(mature seeds|without salt|dry heat|drained|salad or cooking)$/,
  /^(ns as to (?!.*cooking method).*|nfs)$/,
  /^with added (vitamins?|calcium|nutrients)\b.*$/,
  /^vitamins? .*added$/,
  /^with (ara and dha|iron)$/
]
const isPlain = (part: string) => PLAIN.some(r => r.test(part.toLowerCase()))

/** The same in fewer words. */
const SHORTER: [RegExp, string][] = [
  [/^broilers? or fryers?$/i, 'broiler'],
  [/^separable lean only$/i, 'lean only'],
  [/^(separable )?lean and fat$/i, 'with fat'],
  [/^ns as to .*cooking method$/i, 'cooked'],
  [/^meat and skin$/i, 'with skin'],
  [/^skin eaten$/i, 'with skin'],
  [/^skin not eaten$/i, 'no skin'],
  [/^skin \/ coating eaten$/i, 'with coating'],
  [/^skin \/ coating not eaten$/i, 'no coating'],
  [/^composite of (trimmed )?retail cuts.*$/i, 'all cuts'],
  [/^trimmed to (.*fat)$/i, '$1'],
  [/ with equal volume /i, ' with '],
  [/^\d+% lean meat \/ (\d+% fat)$/i, '$1']
]

/** Between the commas, those inside brackets left alone. */
const partsOf = (name: string): string[] =>
  name
    .replace(/baked, broiled, or roasted/i, 'baked or roasted')
    .split(/,(?![^(]*\))/)
    .map(p => p.trim())
    .filter(Boolean)

/** The parts a list can do without. */
function spare(parts: readonly string[]): Set<string> {
  const out = new Set(parts.filter((p, i) => i > 0 && isPlain(p)))
  const left = () => parts.filter(p => !out.has(p))
  // "cooked, grilled": grilled is cooked
  if (parts.some((p, i) => i > 0 && COOKED_BY.test(p))) for (const p of parts) if (/^cooked$/i.test(p)) out.add(p)
  // meat is fresh unless it says cured
  if (MEAT.test(parts[0] ?? '')) for (const p of parts) if (/^fresh$/i.test(p)) out.add(p)
  const [shelf, food] = left()
  if (shelf && food && SHELF.test(shelf) && !STATE.test(food)) out.add(shelf)
  const [meat, primal, cut] = left()
  if (meat && primal && cut && MEAT.test(meat) && PRIMAL.test(primal) && CUT.test(cut) && CUT_ITSELF.test(cut))
    out.add(primal)
  return out
}

const NOT = /^(not|no|without)$/i
const LEADS_ON = /^(with|without|not|no|and|or|and\/or|of|on|in|from|made|to|for|including|excluding|a|the)$/i

/** The words to show, on two lines: the last ones give way, but none of `keep` and none a state is told by. */
function fit(text: string, max: number, keep: (word: string) => boolean): string {
  const words: string[] = text.match(/\([^)]*\),?|\S+/g) ?? []
  const first = words.findIndex(w => w.endsWith(',')) + 1 || words.length
  const show = () =>
    words
      .filter((w, i) => w !== '…' || words[i - 1] !== '…')
      .join(' ')
      .replaceAll(/,? …/g, ' …')
  // "with" says nothing once what follows is gone
  const kept = (i: number) => keep(words[i] ?? '') && !(LEADS_ON.test(words[i] ?? '') && words[i + 1] === '…')
  const goes = (i: number) =>
    i >= first &&
    words[i] !== '…' &&
    !kept(i) &&
    // "baked or broiled", "not reconstituted"
    !(LEADS_ON.test(words[i] ?? '') && kept(i + 1) && (kept(i - 1) || NOT.test(words[i] ?? '')))
  const starts = words.map((_, i) => words.findLastIndex((w, k) => k < i && w.endsWith(',')) + 1)
  const partLength = (i: number) => starts.filter(from => from === starts[i]).length
  /** Where to cut from: a short part goes whole, since half of "lean only" says something else. */
  const start = (i: number) => {
    const from = starts[i] ?? i
    return partLength(i) < 4 && words.slice(from, i + 1).every((_, n) => goes(from + n)) ? from : i
  }
  for (let i = words.length - 1; i >= first && show().length > max; i--) {
    if (!goes(i)) continue
    const from = start(i)
    words.fill('…', from, i + 1)
    i = from
    while (goes(i - 1) && LEADS_ON.test(words[i - 1] ?? '')) words[--i] = '…'
  }
  return show()
}

const bare = (word: string) => word.replace(/[,;:]$/, '').toLowerCase()

const shorter = (part: string) => SHORTER.reduce((s, [r, to]) => s.replace(r, to), part)

/** The name without the parts in `out`; `say` are the ones it has to say. */
function said(
  parts: readonly string[],
  out: ReadonlySet<string>,
  say: readonly string[] = [],
  max = TWO_LINES
): string {
  const left = parts.filter(p => !out.has(p))
  // the cut follows the animal, also when something said again stands between them
  const cut = left.findIndex((p, i) => i > 0 && !say.includes(p))
  if (MEAT.test(left[0] ?? '') && CUT.test(left[cut] ?? '')) left.splice(0, 1, `${left[0]} ${left.splice(cut, 1)[0]}`)
  // one that has to be told from another says at least what it is: "Soup, cream", "Beef chuck, cross rib roast"
  const what = left[1] && left[1].split(' ').length < 4 ? [left[1]] : []
  const must = new Set(
    [...(say.length ? [...say, ...what] : []), ...left.slice(1).filter(p => FATTY.test(shorter(p)))]
      .flatMap(p => shorter(p).split(' '))
      .map(bare)
  )
  const s = fit(left.map(shorter).join(', '), max, w => (STATE.test(w) && !w.startsWith('(')) || must.has(bare(w)))
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** Your own foods and the products of a brand keep the name they were given. */
const isCatalogue = (f: Named) => !f.brand && (f.source === 'usda' || f.source === 'cnf')

/** One food by itself, for a message. */
export const shortName = (f: NamedFood, names: Names): string => ownName(names, f.id) ?? inShort(f)

function inShort(f: Named): string {
  if (!isCatalogue(f)) return f.name
  const parts = partsOf(f.name)
  return said(parts, spare(parts))
}

/** What a message holds on two lines at 360 px: beside Undo, and over it when there is a second button. */
const SAID = 36
const SAID_WIDE = 56

/** The letters of a text, a capital for one and a half: many products are named in capitals. */
const width = (s: string) => s.length + (s.match(/\p{Lu}/gu)?.length ?? 0) / 2
function cut(s: string, max: number): string {
  if (width(s) <= max) return s
  const signs = Array.from(new Intl.Segmenter().segment(s), x => x.segment) // an emoji stays whole
  while (signs.length && width(signs.join('')) > max - 1) signs.pop()
  return signs.join('').trimEnd() + '…'
}

/** "Logged Greek yoghurt … · Breakfast": the name gives way, so that it stays on two lines. `wide`: a second button. */
export function loggedText(name: string, meal: string | null = null, wide = false): string {
  const end = meal ? ` · ${cut(meal, 14)}` : ''
  const room = (wide ? SAID_WIDE : SAID) - t('Logged {0}', '').length - end.length
  return t('Logged {0}', cut(name, room)) + end
}

/** A name as a list shows it. */
export interface Shown {
  text: string
  /** a given name past two lines may be cut off there: none of the list starts like it */
  fold: boolean
  /** the food's real name, where `text` is this person's own for it */
  real?: string
  /** another food of the list is shown by the same name of one's own: only `real` tells them apart */
  alike?: boolean
}

/** A given name is cut off at two lines, about this many letters, unless another one starts the same. */
const STARTS = 30

/** A name as the eye takes it: capitals, commas and "…" tell nothing apart. */
const look = (name: string) =>
  name
    .toLowerCase()
    .replaceAll(/[ ,…]+/g, ' ')
    .trim()

/** The names of one list, in its order: no two different foods of it read the same, unless this person calls both so. */
export function listNames(list: readonly NamedFood[], own: Names): Shown[] {
  const real = toldApart(list)
  const names = list.map((f, i) => ownName(own, f.id) ?? real[i] ?? f.name)
  const starts = names.map(n => n.slice(0, STARTS).toLowerCase())
  return list.map((f, i) => {
    const text = names[i] ?? f.name
    const given = !!ownName(own, f.id) || !isCatalogue(f)
    const fold = given && !names.some((n, k) => n !== text && starts[k] === starts[i])
    if (!realName(own, f.id, f.name)) return { text, fold }
    const alike = names.some((n, k) => list[k]?.id !== f.id && look(n) === look(text))
    return { text, fold, real: real[i] ?? f.name, alike }
  })
}

/** The same for recipes and saved meals, which all have the name they were given. */
export const givenNames = (list: readonly { name: string }[]): Shown[] =>
  listNames(
    list.map(x => ({ name: x.name, source: 'user' })),
    new Map()
  )

function toldApart(list: readonly Named[]): string[] {
  let names = list.map(inShort)
  // what tells them apart, on two lines, else on three, else the full name
  for (const max of [TWO_LINES, THREE_LINES, Infinity]) {
    const by = new Map<string, Set<string>>()
    for (const [i, f] of list.entries()) {
      const key = look(names[i] ?? '')
      by.set(key, (by.get(key) ?? new Set()).add(f.name))
    }
    names = list.map((f, i) => {
      const shown = names[i] ?? f.name
      const group = by.get(look(shown))
      if (!group || group.size < 2 || !isCatalogue(f)) return shown
      return max === Infinity ? f.name : apart(f, [...group], max)
    })
  }
  return names
}

/** The short name with the part that only this food has, or else all that not every one of the others has. */
function apart(f: Named, group: readonly string[], max: number): string {
  const others = group.filter(n => n !== f.name).map(n => partsOf(n.toLowerCase()))
  const parts = partsOf(f.name)
  const out = spare(parts)
  const has = (p: string) => (o: readonly string[]) => o.includes(p.toLowerCase())
  const telling = parts.filter(p => !/^cooked$/i.test(p) && !others.every(has(p)))
  const own = telling.filter(p => !others.some(has(p))).sort((a, b) => a.length - b.length)
  const say = own.length ? own.slice(0, 1) : telling
  for (const p of say) out.delete(p)
  return said(parts, out, say, max)
}
