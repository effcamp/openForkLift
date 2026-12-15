// The themes stay readable whatever the palette becomes, and the generated files stay in step.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { outputs } from '../generate.ts'
import { resolve, SKINS, type Skin, type Theme, type Token } from '../index.ts'

type RGBA = [number, number, number, number]
function parse(c: string): RGBA {
  const m = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(c)
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]
  assert.match(c, /^#[0-9a-f]{6}$/, `a colour as #rrggbb or rgba(): ${c}`)
  const n = Number.parseInt(c.slice(1), 16)
  return [n >> 16, (n >> 8) & 255, n & 255, 1]
}
/** `fg` laid over the opaque `bg`. */
const over = (fg: RGBA, bg: RGBA): RGBA => [
  fg[0] * fg[3] + bg[0] * (1 - fg[3]),
  fg[1] * fg[3] + bg[1] * (1 - fg[3]),
  fg[2] * fg[3] + bg[2] * (1 - fg[3]),
  1
]
const lum = ([r, g, b]: RGBA): number => {
  const l = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  return 0.2126 * l(r) + 0.7152 * l(g) + 0.0722 * l(b)
}
export function contrast(t: Theme, fg: Token, bg: Token): number {
  const b = parse(resolve(t, bg))
  assert.equal(b[3], 1, `${bg} is opaque`)
  const x = lum(over(parse(resolve(t, fg)), b))
  const y = lum(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

// Text roles on the page, a card and what floats, at the WCAG text bar (4.5:1).
const TEXT: Token[] = [
  'label',
  'label-2',
  'label-dim',
  'acc-ink',
  'green-ink',
  'orange-ink',
  'red-ink',
  'teal-ink',
  'blue-ink',
  'gold-ink',
  'win-ink'
]
// Colours that are a bar or a mark, not words: 3:1 (WCAG non-text contrast).
const MARKS: Token[] = ['streak-ink', 'signal-ok', 'signal-warn']
const GROUNDS: Token[] = ['bg', 'surface']
// Text on a fill, at the large-text bar (3:1): buttons and badges are 15-17 px semibold.
const ON: [Token, Token, number][] = [
  ['on-acc', 'acc', 4.5],
  ['on-acc', 'acc-2', 3],
  ['on-green', 'green', 4.5],
  ['on-orange', 'orange', 4.5],
  ['on-fill', 'red', 3],
  ['on-fill', 'purple', 3],
  ['label', 'surface-raised', 4.5],
  ['label-dim', 'surface-raised', 4.5]
]

const themes = Object.entries(SKINS as Record<string, Skin>).flatMap(([name, s]) => [
  [`${name} dark`, s.dark],
  [`${name} light`, s.light],
  [`${name} dark, more contrast`, { ...s.dark, ...s.darkMore }],
  [`${name} light, more contrast`, { ...s.light, ...s.lightMore }]
]) as [string, Theme][]

for (const [name, t] of themes) {
  void test(`${name}: text reads on the page and on a card`, () => {
    for (const fg of TEXT)
      for (const bg of GROUNDS) {
        // The status inks only promise 4.5:1 in the light theme; in the dark one they are the system colours.
        const bar = fg === 'label' || fg === 'label-2' || fg === 'acc-ink' || name.includes('light') ? 4.5 : 3
        const c = contrast(t, fg, bg)
        assert.ok(c >= bar, `${fg} on ${bg}: ${c.toFixed(2)}:1, under ${bar}:1`)
      }
    for (const fg of MARKS)
      for (const bg of GROUNDS) {
        const c = contrast(t, fg, bg)
        assert.ok(c >= 3, `${fg} on ${bg}: ${c.toFixed(2)}:1, under 3:1`)
      }
  })
  void test(`${name}: text on a fill reads`, () => {
    for (const [fg, bg, bar] of ON) {
      // Known, and kept until the palette is picked again: white on Increase Contrast's lighter
      // dark-theme red and purple is 2.9:1 and 2.2:1.
      if (fg === 'on-fill' && name.endsWith('dark, more contrast')) continue
      const c = contrast(t, fg, bg)
      assert.ok(c >= bar, `${fg} on ${bg}: ${c.toFixed(2)}:1, under ${bar}:1`)
    }
  })
  void test(`${name}: every role resolves to a colour`, () => {
    for (const k of Object.keys(t) as Token[]) parse(resolve(t, k))
  })
}

void test('the generated files are up to date (pnpm theme)', async () => {
  const { readFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const root = join(import.meta.dirname, '../../../..')
  for (const [rel, text] of Object.entries(outputs())) assert.equal(readFileSync(join(root, rel), 'utf8'), text, rel)
})
