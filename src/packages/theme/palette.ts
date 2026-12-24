// The raw colours: every colour the app draws is one of these, picked by a theme (themes.ts).
// Changing the app's colours means editing this file (and, for a new role, themes.ts), then
// `pnpm theme` to write the CSS, the Android colours and the manifest from it (README.md).
//
// Names say what a colour is, not where it is used: a hue and a step, or the system colour it
// copies. Where it is used is the theme's job.

/** A colour with an alpha, as CSS: `alpha('#3c3c43', 0.6)` is `rgba(60,60,67,.6)`. */
export function alpha(hex: string, a: number): string {
  const n = Number.parseInt(hex.slice(1), 16)
  const s = String(a).replace(/^0\./, '.')
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${s})`
}

export const black = '#000000'
export const white = '#ffffff'

/** The greys of the light theme's surfaces (Apple's grouped backgrounds and fills). */
export const neutral = {
  25: '#f9f9fb',
  50: '#f7f7fa',
  75: '#f2f2f7',
  100: '#ececef',
  150: '#e3e3e8'
} as const

/** The greys of the dark theme's surfaces, one set per background a person can pick: no tint of any colour (issue #327). */
export const greys = {
  black: { bg: '#000000', el: '#0d0d0d', card: '#1a1a1a', fill: '#262626', track: '#363636', sel: '#5c5c5c' },
  charcoal: { bg: '#121212', el: '#181818', card: '#1f1f1f', fill: '#2b2b2b', track: '#3a3a3a', sel: '#5e5e5e' },
  grey: { bg: '#1e1e1e', el: '#242424', card: '#2c2c2c', fill: '#383838', track: '#474747', sel: '#666666' }
} as const

/** What the dark theme's lines and fills are laid on at an alpha. */
export const darkLine = '#9a9a9a'

/**
 * The accents a person can pick. `dark` and `light`: the fill, its pressed shade, the words on it,
 * and the accent as words (the dark theme's fills read as words too). `more`: the light theme's
 * words under Increase Contrast.
 */
export const accents = {
  yellow: {
    dark: { fill: '#ffd24d', press: '#ebb92b', on: '#241a00' },
    light: { fill: '#f2b90f', press: '#d99f00', on: '#241a00', ink: '#765600', more: '#573f00' }
  },
  orange: {
    dark: { fill: '#ff9248', press: '#ec7a2c', on: '#2a1200' },
    light: { fill: '#f27d1f', press: '#d96a10', on: '#2a1200', ink: '#9c4300', more: '#733100' }
  },
  pink: {
    dark: { fill: '#ff8db4', press: '#f06a99', on: '#33081a' },
    light: { fill: '#e8528a', press: '#d03d75', on: '#2b0614', ink: '#b01e56', more: '#861040' }
  },
  violet: {
    dark: { fill: '#b79dff', press: '#9c7ef5', on: '#180d36' },
    light: { fill: '#7a5ce0', press: '#6646cf', on: '#ffffff', ink: '#5f41c4', more: '#462a9e' }
  },
  blue: {
    dark: { fill: '#6cb4ff', press: '#4a9af0', on: '#06192c' },
    light: { fill: '#1a70d2', press: '#155fb5', on: '#ffffff', ink: '#0058c4', more: '#00418f' }
  },
  teal: {
    dark: { fill: '#5fd4c4', press: '#3fb8a8', on: '#05211e' },
    light: { fill: '#14a596', press: '#0f8c7f', on: '#03201d', ink: '#0b6b61', more: '#084f48' }
  },
  // no colour at all: white on the dark theme, near-black on the light one
  plain: {
    dark: { fill: '#f2f2f2', press: '#d0d0d0', on: '#111111' },
    light: { fill: '#1c1c1e', press: '#3a3a3c', on: '#ffffff', ink: '#1c1c1e', more: '#000000' }
  }
} as const

/** The light theme's greys for text, lines and fills, laid on at an alpha (Apple's label and fill). */
export const tint = {
  labelLight: '#3c3c43',
  fill: '#767680'
} as const

/** The printed report's green (Tailwind's lime ramp). */
export const lime = {
  400: '#a3e635',
  500: '#84cc16',
  700: '#4d7c0f',
  800: '#3f6212'
} as const

/** The boot screen's greys, and the word mark in each theme. The logo is the yellow accent's on the charcoal background. */
export const brand = {
  night: greys.charcoal.bg,
  card: greys.charcoal.card,
  ink: '#161616',
  dim: '#b0b0b0',
  fog: '#e8e8e8',
  mist: '#f1f1f1'
} as const

type Hues = Record<
  'blue' | 'green' | 'red' | 'orange' | 'yellow' | 'teal' | 'indigo' | 'pink' | 'purple' | 'mint' | 'grey',
  string
>

/** The dark theme's colours for charts, tiles and status: softer than the system's, so none outshines the accent. */
export const soft: Hues = {
  blue: '#6aa9f7',
  green: '#6fcf97',
  red: '#ee5d5d',
  orange: '#f5a15b',
  yellow: '#f0cd6a',
  teal: '#5cc4d0',
  indigo: '#8c8cf0',
  pink: '#f27ba3',
  purple: '#a974ea',
  mint: '#86dccb',
  grey: '#9a9a9a'
}

/** The heart rate zones, one hue from the lowest up: an order, and no praise or warning in it. */
export const zones = {
  dark: { moderate: '#4d80c4', vigorous: '#8abfff', peak: '#e6f1ff' },
  light: { moderate: '#5f9ee8', vigorous: '#1f66c0', peak: '#08305f' }
} as const

/** Apple's system colours, as iOS draws them in each appearance and with Increase Contrast. */
export const system: Record<'light' | 'darkMore' | 'lightMore', Hues> = {
  light: {
    blue: '#007aff',
    green: '#34c759',
    red: '#ff3b30',
    orange: '#ff9500',
    yellow: '#ffcc00',
    teal: '#30b0c7',
    indigo: '#5856d6',
    pink: '#ff2d55',
    purple: '#af52de',
    mint: '#00c7be',
    grey: '#8e8e93'
  },
  darkMore: {
    blue: '#5cb8ff',
    green: '#4ad968',
    red: '#ff6165',
    orange: '#ffa056',
    yellow: '#fedf43',
    teal: '#3bddec',
    indigo: '#a7aaff',
    pink: '#ff8ac4',
    purple: '#ea8dff',
    mint: '#54dfcb',
    grey: '#aeaeb2'
  },
  lightMore: {
    blue: '#1e6ef4',
    green: '#008932',
    red: '#e9152d',
    orange: '#c55300',
    yellow: '#a16a00',
    teal: '#008198',
    indigo: '#564ade',
    pink: '#e7124d',
    purple: '#b02fc2',
    mint: '#008575',
    grey: '#6c6c70'
  }
}

/** Darker shades that read as text on white (4.5:1 on the light page and card). */
export const ink = {
  green: '#1a7f37',
  greenDeep: '#0f5f27',
  signalGreen: '#1f9d48',
  orange: '#a85200',
  streak: '#e06a00',
  gold: '#8f5e00',
  red: '#d70015',
  teal: '#0e7490',
  blue: '#0058c4'
} as const

/** The printed report's greys (lib/print-doc.ts): ink on white paper. */
export const paper = {
  ink: '#15171c',
  ink2: '#3b404b',
  muted: '#6b7180',
  axis: '#8a909d',
  faint: '#9aa0ad',
  ruleStrong: '#c9cdd6',
  rule: '#e3e6ec',
  grid: '#e9ebf0',
  ruleSoft: '#eff1f5',
  cell: '#f0f1f4',
  screen: '#f2f3f6',
  tint: '#f6f7f9',
  limeSoft: '#f1f9e1',
  limeLine: '#d3eba4',
  lime1: '#e2f5bd',
  lime2: '#bfe57a'
} as const
