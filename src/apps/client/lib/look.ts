// Puts the theme and the look (Settings → Look & Home: background and accent) on the page, where
// theme.css picks its colours from, and keeps the look for the native views that need a value.
import { accentPair, colour, lookOf, type Look, type Mode } from '@forklift/theme'

type Prefs = { theme?: unknown; themeBackground?: unknown; themeAccent?: unknown }

/** theme 'system' follows the phone's or the browser's preference instead of a fixed choice. */
export const resolveTheme = (theme: unknown): Mode =>
  theme === 'light' || theme === 'dark'
    ? theme
    : window.matchMedia?.('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light'

let current: Look = {}

/** Puts `S`'s theme, background and accent on the page root and in the browser's theme-color. */
export function applyLook(S: Prefs): Mode {
  const de = document.documentElement
  const mode = resolveTheme(S.theme)
  const look = lookOf(S)
  current = look
  de.dataset.theme = mode
  de.dataset.background = look.background
  de.dataset.accent = look.accent
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (meta) meta.content = colour('bg', mode, look)
  return mode
}

/** The accent on the page now and the text on it, for what has no profile at hand (the rest alert). */
export const currentAccent = (): { accent: string; ink: string } => accentPair(current)
