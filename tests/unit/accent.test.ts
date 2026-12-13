// The accent colour (Settings, Look): only known accents get onto the page, every accent reads in
// both themes (WCAG AA), and globals.css carries exactly the values of lib/accent.ts.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ACCENTS, ACCENT_IDS, ACCENT_STORAGE_KEY, DEFAULT_ACCENT, accentCss, accentId, applyAccent, contrast } from '@/lib/accent'

const css = readFileSync(new URL('../../src/app/globals.css', import.meta.url), 'utf8')
const dark = css.slice(css.indexOf(':root {'), css.indexOf(':root[data-theme="light"]'))
const light = css.slice(css.indexOf(':root[data-theme="light"]'), css.indexOf('@media (prefers-color-scheme: light)'))
const lightAuto = css.slice(css.indexOf('@media (prefers-color-scheme: light)'), css.indexOf('@media (prefers-contrast: more)'))
function token(block: string, name: string) {
  const m = block.match(new RegExp(`${name}:\\s*([^;]+);`))
  if (!m) throw new Error(`${name} missing`)
  return m[1].trim()
}
/** `top` at `alpha` over `under`, as color-mix(in srgb, top alpha%, transparent) paints it */
function over(top: string, under: string, alpha: number) {
  const ch = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
  const [a, b] = [ch(top), ch(under)]
  return '#' + a.map((v, i) => Math.round(v * alpha + b[i] * (1 - alpha)).toString(16).padStart(2, '0')).join('')
}
const grounds = (block: string) => ['--bg', '--surface', '--bg-el'].map((n) => token(block, n))

describe('accent validation', () => {
  it('keeps a known accent and falls back to lime for anything else', () => {
    expect(DEFAULT_ACCENT).toBe('lime')
    expect(ACCENT_IDS[0]).toBe('lime')
    for (const id of ACCENT_IDS) expect(accentId(id)).toBe(id)
    for (const junk of [undefined, null, '', 'LIME', 'brand', 'url(x)', '#a3e635', 7, {}, ['sky'], 'sky; --acc: red']) expect(accentId(junk), String(junk)).toBe('lime')
  })

  it('puts the accent on the page root, the default as no attribute at all, and remembers it', () => {
    const attrs = new Map<string, string>()
    const store = new Map<string, string>()
    const doc = { documentElement: { setAttribute: (k: string, v: string) => attrs.set(k, v), removeAttribute: (k: string) => attrs.delete(k) } } as unknown as Document
    const g = globalThis as { localStorage?: unknown }
    const before = g.localStorage
    g.localStorage = { setItem: (k: string, v: string) => store.set(k, v) }
    try {
      expect(applyAccent('sky', doc)).toBe('sky')
      expect(attrs.get('data-accent')).toBe('sky')
      expect(store.get(ACCENT_STORAGE_KEY)).toBe('sky')
      expect(applyAccent('nonsense', doc)).toBe('lime')
      expect(attrs.has('data-accent')).toBe(false)
      expect(store.get(ACCENT_STORAGE_KEY)).toBe('lime')
    } finally {
      g.localStorage = before
    }
  })
})

describe('accent contrast (WCAG AA)', () => {
  for (const [theme, block] of [['dark', dark], ['light', light]] as const) {
    for (const id of ACCENT_IDS) {
      const s = ACCENTS[id][theme]
      it(`${id} in ${theme}: text on the fill, and the accent as text on every background`, () => {
        expect(contrast(s.on, s.acc), 'ink on the fill').toBeGreaterThanOrEqual(4.5)
        // while pressed, for a moment: the large-text bar
        expect(contrast(s.on, s.acc2), 'ink on the pressed fill').toBeGreaterThanOrEqual(3)
        for (const bg of grounds(block)) {
          expect(contrast(s.ink, bg), `accent text on ${bg}`).toBeGreaterThanOrEqual(4.5)
          // a tinted button and a "done" chip: accent text on the 16 % accent wash over that background
          expect(contrast(s.ink, over(s.acc, bg, 0.16)), `accent text on its own tint over ${bg}`).toBeGreaterThanOrEqual(4.5)
        }
      })
    }
  }

  it('lime is the logo green, with dark ink on it in both themes (never white)', () => {
    expect(ACCENTS.lime.dark.acc).toBe('#a3e635')
    expect(ACCENTS.lime.light.acc).toBe('#65a30d')
    expect(ACCENTS.lime.dark.on).toBe('#0c0e12')
    expect(ACCENTS.lime.light.on).toBe('#0c0e12')
  })
})

describe('globals.css carries the accents', () => {
  it('has the default accent in the dark block and in both light blocks', () => {
    for (const [block, s] of [[dark, ACCENTS.lime.dark], [light, ACCENTS.lime.light], [lightAuto, ACCENTS.lime.light]] as const) {
      expect(token(block, '--acc')).toBe(s.acc)
      expect(token(block, '--acc-2')).toBe(s.acc2)
      expect(token(block, '--on-acc')).toBe(s.on)
      expect(token(block, '--acc-ink')).toBe(s.ink)
    }
  })

  it('has the generated blocks for every other accent, word for word', () => {
    const a = css.indexOf('/* accents:start')
    const body = css.slice(css.indexOf('\n', a) + 1, css.indexOf('/* accents:end */')).trim()
    expect(body).toBe(accentCss())
    for (const id of ACCENT_IDS.filter((x) => x !== 'lime')) expect(body.split(`[data-accent="${id}"]`).length - 1, id).toBe(3)
  })

  it('no longer spends the system green or white-on-green as the accent', () => {
    expect(css).not.toMatch(/--acc:\s*var\(--green\)/)
    expect(css).not.toContain('#1a7832')
    // accent as words goes through --acc-ink, so a light theme never gets fill-coloured text
    expect(css).not.toMatch(/[ ;{]color: var\(--acc\)/)
    expect(css).toMatch(/\.btn\.primary \{ background: var\(--acc\); color: var\(--on-acc\); \}/)
  })
})
