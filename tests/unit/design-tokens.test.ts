// Shared design tokens, as openGym 1.4.5's design review: the greys that carry words reach 4.5:1 on
// the page and on a card in both themes, and the shared component rules stay in place.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('../../src/app/globals.css', import.meta.url), 'utf8')

type RGB = [number, number, number]
const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB
function parse(v: string, under: RGB): RGB {
  const m = v.match(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/)
  if (!m) return hex(v.trim())
  const a = Number(m[4])
  return [1, 2, 3].map((i, k) => Number(m[i]) * a + under[k] * (1 - a)) as RGB
}
const lum = (c: RGB) => {
  const l = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]
}
const ratio = (a: RGB, b: RGB) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
/** the value of a token inside one block of the stylesheet */
function token(block: string, name: string) {
  const m = block.match(new RegExp(`${name}:\\s*([^;]+);`))
  if (!m) throw new Error(`${name} missing`)
  return m[1].trim()
}
const dark = css.slice(css.indexOf(':root {'), css.indexOf(':root[data-theme="light"]'))
const light = css.slice(css.indexOf(':root[data-theme="light"]'), css.indexOf('@media (prefers-color-scheme: light)'))
const lightAuto = css.slice(css.indexOf('@media (prefers-color-scheme: light)'), css.indexOf('@media (prefers-contrast: more)'))

describe('greys that carry words', () => {
  for (const [theme, block] of [['dark', dark], ['light', light], ['light (system)', lightAuto]] as const) {
    it(`--label-2 and --label-dim reach 4.5:1 on page and card in ${theme}`, () => {
      const bg = hex(token(block, '--bg')), card = hex(token(block, '--surface'))
      for (const name of ['--label-2', '--label-dim']) {
        for (const ground of [bg, card]) expect(ratio(parse(token(block, name), ground), ground), `${name} ${theme}`).toBeGreaterThanOrEqual(4.5)
      }
    })
  }

  it('the two light blocks agree', () => {
    for (const name of ['--label-2', '--label-dim', '--surface-raised', '--raised-line']) expect(token(lightAuto, name), name).toBe(token(light, name))
  })

  it('small text rules never use the placeholder grey', () => {
    expect(css).toMatch(/\.dim \{ color: var\(--label-dim\); \}/)
    expect(css).not.toMatch(/font-size: 0\.(6875|75|8125)rem;[^}]*color: var\(--label-3\)/)
  })
})

describe('shared component rules', () => {
  it('has the raised surface and the press tiers', () => {
    for (const name of ['--surface-raised', '--raised-line', '--press-fill', '--press-scale', '--press-scale-sm', '--press-scale-card']) expect(dark).toContain(name + ':')
  })
  it('never transitions everything', () => {
    expect(css).not.toMatch(/transition:\s*all/)
  })
})
