// What the app draws with: the roles (TOKENS), and the dark and the light theme that give every role
// a colour from the palette, with Increase Contrast changes to each. On top of them a person picks
// two things in Settings (a Look): the dark theme's background (BACKGROUNDS) and the accent of both
// themes (ACCENTS). Each is a small set of roles, and the two sets share none, so any background
// goes with any accent. TypeScript makes both themes fill every role.
//
// A value is a palette colour, an alpha of one (`alpha()`), or another role of the same theme
// (`ref('green')`), which then follows that role, Increase Contrast included.
import {
  accents,
  alpha,
  black,
  brand,
  darkLine,
  greys,
  ink,
  lime,
  neutral,
  paper,
  soft,
  system,
  tint,
  white,
  zones
} from './palette.ts'

/** Every role, as its CSS custom property is named (without the `--`). */
export const TOKENS = [
  // surfaces, dark to light in the dark theme
  'bg', // the page
  'bg-el', // what sits over the page: sheets, bars
  'surface', // a card, a grouped list
  'surface-2', // a pressed or nested fill
  'surface-3', // a control's track (segments, a switch that is off)
  'surface-raised', // what floats: a dialog, the rest timer, a tooltip
  'raised-line', // the hairline round what floats
  'bar', // the tab bar (drawn at 94 % over a blur)
  'fill', // a search field's or a segmented control's track
  'seg-sel', // the selected segment
  'knob', // a switch's and a slider's knob
  'knob-on', // the knob of a switch that is on
  'paper', // a backdrop that has to be white whatever the theme: a QR code, a product photo
  // text
  'label',
  'label-2',
  'label-3',
  'label-4',
  'label-dim', // the second voice on a raised surface
  'placeholder',
  // lines
  'sep',
  'sep-op', // a line over a blur
  // the system colours: decoration, charts, settings tiles, status
  'blue',
  'green',
  'red',
  'orange',
  'yellow',
  'teal',
  'indigo',
  'pink',
  'purple',
  'mint',
  'grey',
  // the accent
  'acc', // a fill: a primary button, a switch that is on
  'acc-2', // the same, pressed
  'on-acc', // text on the accent
  'acc-suggested', // the accent's light version: an answer that was filled in for you, until you tap it
  'acc-ink', // the accent as text, an icon or a focus ring (4.5:1)
  'knob-ring', // the ring round a white knob on a light accent
  // text and glyphs on a coloured fill
  'on-fill', // on a saturated fill (red, purple, a tile's tint)
  'on-green',
  'on-orange',
  // the status colours as text or a thin line, readable on the page and on a card
  'green-ink',
  'orange-ink',
  'red-ink',
  'teal-ink',
  'blue-ink',
  'gold-ink', // yellow as text: the weight goal, effort, PR badges, favourites
  'win-ink', // a won comparison
  'streak-ink',
  'signal-ok', // a device that syncs
  'signal-warn', // a device in trouble
  'fat-line', // body fat beside the weight line (Home)
  'heart', // the heart-rate glyph
  // the heart rate zones, in charts
  'zone-moderate',
  'zone-vigorous',
  'zone-peak',
  // shadows and what dims the page
  'shadow', // mixed to an alpha in each shadow
  'scrim', // behind a viewer, a camera, a dialog
  'on-scrim', // a glyph or a frame over the scrim
  // the logo
  'brand',
  'brand-word' // "Fork" beside the yellow "Lift"
] as const

export type Token = (typeof TOKENS)[number]
export type Theme = Record<Token, string>
/**
 * Roles also wanted at an alpha, as `--<role>-<percent>` (`--shadow-55` is the shadow colour at
 * 55 %). Plain colours, not color-mix(), so every browser the app runs in draws them.
 */
export const ALPHAS: Partial<Record<Token, number[]>> = {
  shadow: [6, 12, 15, 16, 18, 22, 24, 28, 40, 45, 50, 52, 55, 80],
  'on-scrim': [8, 12, 50, 75],
  yellow: [32]
}

/** Another role of the same theme. */
export const ref = (t: Token): string => `var(--${t})`

const background = (g: (typeof greys)[keyof typeof greys]) =>
  ({
    bg: g.bg,
    'bg-el': g.el,
    surface: g.card,
    'surface-2': g.fill,
    'surface-3': g.track,
    'surface-raised': g.fill,
    'seg-sel': g.sel
  }) satisfies Partial<Theme>

/** The dark theme's backgrounds, in the order Settings lists them. The light theme has the one. */
export const BACKGROUNDS = {
  black: background(greys.black),
  charcoal: background(greys.charcoal),
  grey: background(greys.grey)
}
export type Background = keyof typeof BACKGROUNDS
export const DEFAULT_BACKGROUND: Background = 'charcoal'

export interface AccentRoles {
  dark: Partial<Theme> & Pick<Theme, 'acc' | 'acc-2' | 'on-acc' | 'acc-suggested'>
  light: Partial<Theme> & Pick<Theme, 'acc' | 'acc-2' | 'on-acc' | 'acc-suggested' | 'acc-ink'>
  /** The light theme's change under Increase Contrast; the dark accents need none. */
  lightMore: Partial<Theme>
}
// Light enough for the page's own text on it, and plainly not the accent itself.
const SUGGESTED = { dark: 0.32, light: 0.22 }
const accent = (
  { dark: d, light: l }: (typeof accents)[keyof typeof accents],
  darkToo: Partial<Theme> = {}
): AccentRoles => ({
  dark: { acc: d.fill, 'acc-2': d.press, 'on-acc': d.on, 'acc-suggested': alpha(d.fill, SUGGESTED.dark), ...darkToo },
  light: {
    acc: l.fill,
    'acc-2': l.press,
    'on-acc': l.on,
    'acc-suggested': alpha(l.fill, SUGGESTED.light),
    'acc-ink': l.ink
  },
  lightMore: { 'acc-ink': l.more }
})

/**
 * The accents, in the order Settings lists them. The second argument moves a dark-theme colour that
 * would be lost beside the accent: the fat and carbs bars under the energy bar, body fat beside weight.
 */
export const ACCENTS = {
  yellow: accent(accents.yellow),
  orange: accent(accents.orange, { orange: soft.yellow }),
  pink: accent(accents.pink),
  violet: accent(accents.violet, { 'fat-line': ref('pink') }),
  blue: accent(accents.blue, { blue: soft.indigo }),
  teal: accent(accents.teal),
  // a white switch needs a dark knob
  plain: accent(accents.plain, { 'knob-on': greys.charcoal.card })
}
export type Accent = keyof typeof ACCENTS
export const DEFAULT_ACCENT: Accent = 'yellow'

/** What a person picked in Settings; what is missing is the default. */
export interface Look {
  background?: Background
  accent?: Accent
}

export const dark: Theme = {
  ...BACKGROUNDS[DEFAULT_BACKGROUND],
  'raised-line': alpha(white, 0.1),
  bar: ref('bg-el'),
  fill: alpha(darkLine, 0.2),
  knob: white,
  'knob-on': white,
  paper: white,
  label: white,
  'label-2': alpha(white, 0.7),
  'label-3': alpha(white, 0.42),
  'label-4': alpha(white, 0.24),
  'label-dim': alpha(white, 0.7),
  placeholder: ref('label-3'),
  sep: alpha(darkLine, 0.28),
  'sep-op': alpha(darkLine, 0.2),
  ...soft,
  'acc-ink': ref('acc'),
  'knob-ring': alpha(black, 0.28),
  'on-fill': white,
  'on-green': brand.night,
  'on-orange': black,
  'green-ink': ref('green'),
  'orange-ink': ref('orange'),
  'red-ink': ref('red'),
  'teal-ink': ref('teal'),
  'blue-ink': ref('blue'),
  'gold-ink': ref('yellow'),
  'win-ink': ref('green'),
  'streak-ink': ref('orange'),
  'signal-ok': ref('green'),
  'signal-warn': ref('orange'),
  'fat-line': ref('purple'),
  heart: ref('pink'),
  'zone-moderate': zones.dark.moderate,
  'zone-vigorous': zones.dark.vigorous,
  'zone-peak': zones.dark.peak,
  shadow: black,
  scrim: black,
  'on-scrim': white,
  brand: accents.yellow.dark.fill,
  'brand-word': brand.mist,
  ...ACCENTS[DEFAULT_ACCENT].dark
}

export const light: Theme = {
  bg: neutral[75],
  'bg-el': neutral[50],
  surface: white,
  'surface-2': neutral[100],
  'surface-3': neutral[150],
  'surface-raised': white,
  'raised-line': alpha(tint.labelLight, 0.1),
  bar: neutral[25],
  fill: alpha(tint.fill, 0.12),
  'seg-sel': white,
  knob: white,
  'knob-on': white,
  paper: white,
  label: black,
  // .75, not the system's .60: at .60 the secondary text was 3.5:1 on a white card and 3.2:1 on
  // the grey page. .75 is 5.2:1 and 4.9:1, still plainly the second voice next to the black.
  'label-2': alpha(tint.labelLight, 0.75),
  'label-3': alpha(tint.labelLight, 0.3),
  'label-4': alpha(tint.labelLight, 0.16),
  'label-dim': alpha(tint.labelLight, 0.75),
  placeholder: alpha(tint.labelLight, 0.8),
  sep: alpha(tint.labelLight, 0.29),
  'sep-op': alpha(tint.labelLight, 0.2),
  ...system.light,
  'knob-ring': alpha(black, 0.28),
  'on-fill': white,
  'on-green': brand.night,
  'on-orange': black,
  'green-ink': ink.green,
  'orange-ink': ink.orange,
  'red-ink': ink.red,
  'teal-ink': ink.teal,
  'blue-ink': ink.blue,
  'gold-ink': ink.gold,
  'win-ink': ink.green,
  'streak-ink': ink.streak,
  'signal-ok': ink.signalGreen,
  'signal-warn': system.lightMore.orange,
  'fat-line': ref('purple'),
  heart: ref('pink'),
  'zone-moderate': zones.light.moderate,
  'zone-vigorous': zones.light.vigorous,
  'zone-peak': zones.light.peak,
  shadow: black,
  scrim: black,
  'on-scrim': white,
  brand: accents.yellow.light.fill,
  'brand-word': brand.ink,
  ...ACCENTS[DEFAULT_ACCENT].light
}

// Increase Contrast (prefers-contrast: more): Apple's increased-contrast system colours, firmer
// secondary text and lines. The accent keeps its shades; its words go one step deeper in the light
// theme (7:1 on white).
export const darkMore: Partial<Theme> = {
  ...system.darkMore,
  'label-2': alpha(white, 0.85),
  'label-3': alpha(white, 0.62),
  'label-4': alpha(white, 0.42),
  'label-dim': alpha(white, 0.8),
  sep: alpha(darkLine, 0.6),
  'sep-op': alpha(darkLine, 0.5)
}
export const lightMore: Partial<Theme> = {
  ...system.lightMore,
  'label-2': alpha(tint.labelLight, 0.82),
  'label-3': alpha(tint.labelLight, 0.6),
  'label-4': alpha(tint.labelLight, 0.4),
  'label-dim': alpha(tint.labelLight, 0.82),
  sep: alpha(tint.labelLight, 0.6),
  'sep-op': alpha(tint.labelLight, 0.5),
  'green-ink': ink.greenDeep,
  'win-ink': ink.greenDeep,
  'on-green': white,
  'signal-ok': ink.greenDeep,
  'signal-warn': ref('orange'),
  ...ACCENTS[DEFAULT_ACCENT].lightMore
}

/** The printed report's colours: one light set, since paper has no dark mode (lib/print-doc.ts). */
export const PRINT = {
  ink: paper.ink,
  'ink-2': paper.ink2,
  muted: paper.muted,
  axis: paper.axis,
  faint: paper.faint,
  'rule-strong': paper.ruleStrong,
  rule: paper.rule,
  grid: paper.grid,
  'rule-soft': paper.ruleSoft,
  cell: paper.cell,
  tint: paper.tint,
  paper: white,
  screen: paper.screen,
  shadow: black,
  brand: accents.yellow.light.fill,
  'brand-word': brand.ink,
  lime: lime[400],
  'lime-ink': lime[700],
  'lime-deep': lime[800],
  'lime-soft': paper.limeSoft,
  'lime-line': paper.limeLine,
  'lime-1': paper.lime1,
  'lime-2': paper.lime2,
  'lime-3': lime[500]
} as const

/** The boot screen in index.html, drawn before the app knows the theme: the logo on its charcoal,
 * the same as the native splash. Put in as `%theme.<key>%` at build time (the client's vite.config.js). */
export const BOOT = {
  night: brand.night,
  mark: accents.yellow.dark.fill,
  text: brand.fog,
  'code-bg': brand.card,
  'code-text': brand.dim
} as const
