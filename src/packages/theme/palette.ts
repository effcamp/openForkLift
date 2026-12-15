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

/** The greys of the surfaces, light to dark (Apple's grouped backgrounds and fills). */
export const neutral = {
  25: '#f9f9fb',
  50: '#f7f7fa',
  75: '#f2f2f7',
  100: '#ececef',
  150: '#e3e3e8',
  600: '#636366',
  700: '#3a3a3c',
  800: '#2c2c2e',
  850: '#1c1c1e',
  900: '#0e0e10'
} as const

/** The greys text, lines and fills are laid on at an alpha (Apple's label, separator and fill). */
export const tint = {
  labelDark: '#ebebf5',
  labelLight: '#3c3c43',
  sepDark: '#545458',
  fill: '#767680'
} as const

/** The brand's green, the logo's (Tailwind's lime ramp, plus one text shade between 700 and 800). */
export const lime = {
  400: '#a3e635',
  500: '#84cc16',
  600: '#65a30d',
  700: '#4d7c0f',
  750: '#4a7a0e',
  800: '#3f6212'
} as const

/** The logo's other colours: the near-black it sits on, and the word mark in each theme. */
export const brand = {
  night: '#0c0e12',
  card: '#1a1d24',
  ink: '#12151b',
  dim: '#a9b0bc',
  fog: '#e6e8ec',
  mist: '#eef1f6'
} as const

type Hues = Record<
  'blue' | 'green' | 'red' | 'orange' | 'yellow' | 'teal' | 'indigo' | 'pink' | 'purple' | 'mint' | 'grey',
  string
>

/** Apple's system colours, as iOS draws them in each appearance and with Increase Contrast. */
export const system: Record<'dark' | 'light' | 'darkMore' | 'lightMore', Hues> = {
  dark: {
    blue: '#0a84ff',
    green: '#30d158',
    red: '#ff453a',
    orange: '#ff9f0a',
    yellow: '#ffd60a',
    teal: '#40c8e0',
    indigo: '#5e5ce6',
    pink: '#ff375f',
    purple: '#bf5af2',
    mint: '#63e6e2',
    grey: '#8e8e93'
  },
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

/** Darker shades of the system colours that read as text on white (4.5:1 on the light page and card). */
export const ink = {
  green: '#1a7f37',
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
