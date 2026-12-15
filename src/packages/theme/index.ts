// The app's colours at run time, for the few places that need a value rather than a CSS variable:
// the browser's theme-color, the native views (rest alert, widget, workout card), the logo and the
// printed report. Everything else uses the CSS variables theme.css defines (README.md).
import { brand as brandColours } from './palette.ts'
import { BOOT, DEFAULT_SKIN, PRINT, SKINS, type SkinName, type Theme, type Token } from './themes.ts'

export { alpha } from './palette.ts'
export {
  BOOT,
  DEFAULT_SKIN,
  PRINT,
  ref,
  SKINS,
  TOKENS,
  type Skin,
  type SkinName,
  type Theme,
  type Token
} from './themes.ts'

export type Mode = 'dark' | 'light'

/** A role's colour in a theme, with `var(--x)` references to other roles followed. */
export function resolve(theme: Theme, token: Token): string {
  let v = theme[token]
  for (let i = 0; i < 10; i++) {
    const m = /^var\(--([a-z0-9-]+)\)$/.exec(v)
    if (!m) return v
    v = theme[m[1] as Token]
  }
  throw new Error(`theme: ${token} refers round in a circle`)
}

/** The theme for a mode of a skin, Increase Contrast's changes laid over it when `more`. */
export function themeOf(mode: Mode, skin: SkinName = DEFAULT_SKIN, more = false): Theme {
  const s = SKINS[skin]
  const base = s[mode]
  const extra = more ? (mode === 'dark' ? s.darkMore : s.lightMore) : undefined
  return extra ? { ...base, ...extra } : base
}

/** A role's colour in a mode of the default skin. */
export const colour = (token: Token, mode: Mode = 'dark'): string => resolve(themeOf(mode), token)

/** The accent and the text on it, as the native views draw them (they have no light theme of their own). */
export const accentPair = (): { accent: string; ink: string } => ({ accent: colour('acc'), ink: colour('on-acc') })

/** The logo's colours: its green, and the near-black of the splash screen, the boot screen and the manifest. */
export const logo = { green: colour('brand'), night: brandColours.night } as const

/** The printed report's colours as CSS custom properties, for its :root. */
export const printVars = (): string =>
  Object.entries(PRINT)
    .map(([k, v]) => `--${k}: ${v};`)
    .join(' ')

/** index.html with its `%theme.<key>%` colours put in (BOOT). */
export function themeHtml(html: string): string {
  return html.replace(/%theme\.([a-z-]+)%/g, (all, k: string) => {
    const v = (BOOT as Record<string, string>)[k]
    if (!v) throw new Error(`index.html: no boot colour ${all} (src/packages/theme BOOT)`)
    return v
  })
}
