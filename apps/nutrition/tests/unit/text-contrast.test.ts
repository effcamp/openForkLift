// Status colours used as text must stay readable in light mode (WCAG AA, 4.5:1 for small text).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('../../src/app/globals.css', import.meta.url), 'utf8')

function luminance(hex: string) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
const ratio = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

describe('text colour tokens', () => {
  const tokens = ['--red-t', '--orange-t', '--green-t', '--blue-t', '--yellow-t', '--grey-t']

  it('are defined for dark and for both ways of getting light mode', () => {
    for (const t of tokens) {
      const defs = [...css.matchAll(new RegExp(`${t}:\\s*([^;]+);`, 'g'))].map((m) => m[1].trim())
      expect(defs.length, t).toBe(3)
      expect(defs[0], `${t} in dark`).toMatch(/^var\(--/)
      expect(defs[1], `${t} in both light blocks`).toBe(defs[2])
    }
  })

  it('reach 4.5:1 on the light surfaces', () => {
    for (const t of tokens) {
      const light = [...css.matchAll(new RegExp(`${t}:\\s*(#[0-9a-f]{6});`, 'gi'))][0][1]
      for (const bg of ['#ffffff', '#f2f2f7', '#f7f7fa']) expect(ratio(light, bg), `${t} on ${bg}`).toBeGreaterThanOrEqual(4.5)
    }
  })
})
