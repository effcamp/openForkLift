// Five dark palettes to choose from (a trial, not for main): each changes the dark theme only.
import { alpha } from './palette.ts'
import type { Skin, Theme } from './themes.ts'

interface Palette {
  bg: string
  el: string
  surface: string
  s2: string
  s3: string
  sel: string
  /** white, tinted: text at its alphas */
  text: string
  /** lines and fills, at an alpha */
  line: string
  acc: string
  acc2: string
  onAcc: string
  hues: Hues
  /** body fat beside the weight line, where purple is too close to the accent */
  fat?: string
}
type Hues = Pick<
  Theme,
  'blue' | 'green' | 'red' | 'orange' | 'yellow' | 'teal' | 'indigo' | 'pink' | 'purple' | 'mint' | 'grey'
>

// Softer than Apple's system colours, so no chart or tile shouts over the accent.
const soft: Hues = {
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
  grey: '#969aa6'
}

type TrialName = 'white' | 'blue' | 'orange' | 'violet' | 'yellow'

// Neutral greys with no tint; only the accent has a colour.
export const PICKS: Record<TrialName, Palette> = {
  white: {
    bg: '#000000',
    el: '#0d0d0d',
    surface: '#1a1a1a',
    s2: '#262626',
    s3: '#363636',
    sel: '#5c5c5c',
    text: '#ffffff',
    line: '#9a9a9a',
    acc: '#f2f2f2',
    acc2: '#d0d0d0',
    onAcc: '#111111',
    hues: { ...soft, grey: '#9a9a9a' }
  },
  blue: {
    bg: '#121212',
    el: '#181818',
    surface: '#1f1f1f',
    s2: '#2b2b2b',
    s3: '#3a3a3a',
    sel: '#5e5e5e',
    text: '#ffffff',
    line: '#9a9a9a',
    acc: '#6cb4ff',
    acc2: '#4a9af0',
    onAcc: '#06192c',
    hues: { ...soft, blue: '#8c9bf5', grey: '#9a9a9a' }
  },
  orange: {
    bg: '#121212',
    el: '#181818',
    surface: '#1f1f1f',
    s2: '#2b2b2b',
    s3: '#3a3a3a',
    sel: '#5e5e5e',
    text: '#ffffff',
    line: '#9a9a9a',
    acc: '#ff9248',
    acc2: '#ec7a2c',
    onAcc: '#2a1200',
    hues: { ...soft, orange: '#f0cd6a', grey: '#9a9a9a' }
  },
  violet: {
    bg: '#1e1e1e',
    el: '#242424',
    surface: '#2c2c2c',
    s2: '#383838',
    s3: '#474747',
    sel: '#666666',
    text: '#ffffff',
    line: '#9a9a9a',
    acc: '#b79dff',
    acc2: '#9c7ef5',
    onAcc: '#180d36',
    hues: { ...soft, grey: '#9a9a9a' },
    fat: soft.pink
  },
  yellow: {
    bg: '#1e1e1e',
    el: '#242424',
    surface: '#2c2c2c',
    s2: '#383838',
    s3: '#474747',
    sel: '#666666',
    text: '#ffffff',
    line: '#9a9a9a',
    acc: '#ffd24d',
    acc2: '#ebb92b',
    onAcc: '#241a00',
    hues: { ...soft, grey: '#9a9a9a' }
  }
}

export function trialSkins(base: Skin): Record<TrialName, Skin> {
  return Object.fromEntries(
    Object.entries(PICKS).map(([name, p]) => [
      name,
      {
        light: base.light,
        dark: {
          ...base.dark,
          ...p.hues,
          bg: p.bg,
          'bg-el': p.el,
          surface: p.surface,
          'surface-2': p.s2,
          'surface-3': p.s3,
          'surface-raised': p.s2,
          'raised-line': alpha(p.text, 0.1),
          fill: alpha(p.line, 0.2),
          'seg-sel': p.sel,
          label: p.text,
          'label-2': alpha(p.text, 0.7),
          'label-3': alpha(p.text, 0.42),
          'label-4': alpha(p.text, 0.24),
          'label-dim': alpha(p.text, 0.7),
          sep: alpha(p.line, 0.28),
          'sep-op': alpha(p.line, 0.2),
          acc: p.acc,
          'acc-2': p.acc2,
          'on-acc': p.onAcc,
          'on-green': '#0b1a10',
          ...(p.fat ? { 'fat-line': p.fat } : {}),
          heart: p.hues.pink,
          brand: p.acc,
          'brand-word': p.text
        }
      } satisfies Skin
    ])
  ) as Record<TrialName, Skin>
}
