// What the app draws with: the roles (TOKENS), and the themes that give every role a colour from
// the palette. A theme is the dark or the light set; a skin is a dark and a light theme that go
// together, with optional Increase Contrast changes to each. The app ships one skin, `forklift`;
// another is one more entry in SKINS (README.md). TypeScript makes every theme fill every role.
//
// A value is a palette colour, an alpha of one (`alpha()`), or another role of the same theme
// (`ref('green')`), which then follows that role, Increase Contrast included.
import { alpha, black, brand, charcoal, ink, lime, neutral, paper, soft, sun, system, tint, white } from './palette.ts'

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
  // shadows and what dims the page
  'shadow', // mixed to an alpha in each shadow
  'scrim', // behind a viewer, a camera, a dialog
  'on-scrim', // a glyph or a frame over the scrim
  // the logo
  'brand',
  'brand-word' // "Fork" beside the green "Lift"
] as const

export type Token = (typeof TOKENS)[number]
export type Theme = Record<Token, string>
export interface Skin {
  dark: Theme
  light: Theme
  /** Changes under Increase Contrast (prefers-contrast: more). */
  darkMore?: Partial<Theme>
  lightMore?: Partial<Theme>
}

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

const dark: Theme = {
  bg: charcoal.bg,
  'bg-el': charcoal.el,
  surface: charcoal.card,
  'surface-2': charcoal.fill,
  'surface-3': charcoal.track,
  'surface-raised': charcoal.fill,
  'raised-line': alpha(white, 0.1),
  bar: ref('bg-el'),
  fill: alpha(charcoal.line, 0.2),
  'seg-sel': charcoal.sel,
  knob: white,
  paper: white,
  label: white,
  'label-2': alpha(white, 0.7),
  'label-3': alpha(white, 0.42),
  'label-4': alpha(white, 0.24),
  'label-dim': alpha(white, 0.7),
  placeholder: ref('label-3'),
  sep: alpha(charcoal.line, 0.28),
  'sep-op': alpha(charcoal.line, 0.2),
  ...soft,
  acc: sun[400],
  'acc-2': sun[500],
  'on-acc': sun.ink,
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
  shadow: black,
  scrim: black,
  'on-scrim': white,
  brand: lime[400],
  'brand-word': brand.mist
}

const light: Theme = {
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
  // A deeper yellow, which still shows on white as a fill; as text it goes darker still.
  acc: sun[600],
  'acc-2': sun[700],
  'on-acc': sun.ink,
  'acc-ink': sun[800],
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
  shadow: black,
  scrim: black,
  'on-scrim': white,
  brand: lime[400],
  'brand-word': brand.ink
}

export const SKINS = {
  forklift: {
    dark,
    light,
    // Apple's increased-contrast system colours, firmer secondary text and lines. The accent keeps
    // its shades; its words go one step deeper in the light theme (7:1 on white).
    darkMore: {
      ...system.darkMore,
      'label-2': alpha(white, 0.85),
      'label-3': alpha(white, 0.62),
      'label-4': alpha(white, 0.42),
      'label-dim': alpha(white, 0.8),
      sep: alpha(charcoal.line, 0.6),
      'sep-op': alpha(charcoal.line, 0.5),
      'on-acc': black
    },
    lightMore: {
      ...system.lightMore,
      'label-2': alpha(tint.labelLight, 0.82),
      'label-3': alpha(tint.labelLight, 0.6),
      'label-4': alpha(tint.labelLight, 0.4),
      'label-dim': alpha(tint.labelLight, 0.82),
      sep: alpha(tint.labelLight, 0.6),
      'sep-op': alpha(tint.labelLight, 0.5),
      'acc-ink': sun[900],
      'green-ink': ink.greenDeep,
      'win-ink': ink.greenDeep,
      'on-green': white,
      'signal-ok': ink.greenDeep,
      'signal-warn': ref('orange')
    }
  }
} satisfies Record<string, Skin>

export type SkinName = keyof typeof SKINS
export const DEFAULT_SKIN: SkinName = 'forklift'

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

/** The boot screen in index.html, drawn before the app knows the theme: the logo on its near-black,
 * the same as the native splash. Put in as `%theme.<key>%` at build time (the client's vite.config.js). */
export const BOOT = {
  night: brand.night,
  green: lime[400],
  text: brand.fog,
  'code-bg': brand.card,
  'code-text': brand.dim
} as const
