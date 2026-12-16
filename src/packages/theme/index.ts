// The app's colours at run time, for the few places that need a value rather than a CSS variable:
// the browser's theme-color, the native views (rest alert, widget, workout card), the logo and the
// printed report. Everything else uses the CSS variables theme.css defines (README.md).
import { brand as brandColours } from './palette.ts'
import {
  ACCENTS,
  BACKGROUNDS,
  BOOT,
  dark,
  darkMore,
  DEFAULT_ACCENT,
  DEFAULT_BACKGROUND,
  light,
  lightMore,
  PRINT,
  type Accent,
  type Background,
  type Look,
  type Theme,
  type Token
} from './themes.ts'

export { alpha } from './palette.ts'
export {
  ACCENTS,
  BACKGROUNDS,
  BOOT,
  DEFAULT_ACCENT,
  DEFAULT_BACKGROUND,
  PRINT,
  ref,
  TOKENS,
  type Accent,
  type Background,
  type Look,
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

/** The theme for a mode in a look, Increase Contrast's changes laid in when `more`. */
export function themeOf(mode: Mode, look: Look = {}, more = false): Theme {
  const a = ACCENTS[look.accent ?? DEFAULT_ACCENT]
  return mode === 'dark'
    ? { ...dark, ...(more ? darkMore : {}), ...BACKGROUNDS[look.background ?? DEFAULT_BACKGROUND], ...a.dark }
    : { ...light, ...(more ? lightMore : {}), ...a.light, ...(more ? a.lightMore : {}) }
}

/**
 * The look a profile asks for (its `themeBackground` and `themeAccent`). One this version does not
 * know, such as a newer app's, is the default.
 */
export function lookOf(s: { themeBackground?: unknown; themeAccent?: unknown } | null | undefined): Required<Look> {
  const known = <K extends string>(set: Record<K, unknown>, v: unknown, or: K): K =>
    typeof v === 'string' && Object.hasOwn(set, v) ? (v as K) : or
  return {
    background: known<Background>(BACKGROUNDS, s?.themeBackground, DEFAULT_BACKGROUND),
    accent: known<Accent>(ACCENTS, s?.themeAccent, DEFAULT_ACCENT)
  }
}

/** A role's colour in a mode, in the default look unless another is given. */
export const colour = (token: Token, mode: Mode = 'dark', look: Look = {}): string =>
  resolve(themeOf(mode, look), token)

/** The accent and the text on it, as the native views draw them (they have no light theme of their own). */
export const accentPair = (look: Look = {}): { accent: string; ink: string } => ({
  accent: colour('acc', 'dark', look),
  ink: colour('on-acc', 'dark', look)
})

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
