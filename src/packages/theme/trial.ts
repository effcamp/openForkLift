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

type TrialName = 'harbour' | 'ember' | 'dusk' | 'lagoon' | 'clay'

export const PICKS: Record<TrialName, Palette> = {
  // navy and sky blue
  harbour: {
    bg: '#0f1826',
    el: '#142032',
    surface: '#1b2a40',
    s2: '#25374f',
    s3: '#314561',
    sel: '#48607f',
    text: '#e6eefa',
    line: '#7f9cc4',
    acc: '#7dbdff',
    acc2: '#5aa3ee',
    onAcc: '#0b1a2c',
    hues: { ...soft, blue: '#8c9bf5', grey: '#93a1b5' }
  },
  // warm espresso and honey
  ember: {
    bg: '#1a1512',
    el: '#211b17',
    surface: '#2b231e',
    s2: '#382e27',
    s3: '#473b32',
    sel: '#655548',
    text: '#f7ede2',
    line: '#b59a82',
    acc: '#efb54f',
    acc2: '#d99a30',
    onAcc: '#241604',
    hues: { ...soft, green: '#9cc77a', orange: '#f0935a', yellow: '#efc65f', grey: '#a89a8e' }
  },
  // aubergine and lavender
  dusk: {
    bg: '#17132a',
    el: '#1e1935',
    surface: '#282243',
    s2: '#352d56',
    s3: '#443a6b',
    sel: '#5f538c',
    text: '#efeafc',
    line: '#9c8fce',
    acc: '#bda6ff',
    acc2: '#a287f5',
    onAcc: '#1a1036',
    hues: { ...soft, indigo: '#9a9aff', grey: '#9f98b8' },
    fat: soft.pink
  },
  // deep spruce and sea glass
  lagoon: {
    bg: '#0c1c1f',
    el: '#112528',
    surface: '#183034',
    s2: '#213e43',
    s3: '#2c4e54',
    sel: '#426a71',
    text: '#e4f4f3',
    line: '#7fb0b3',
    acc: '#5fd4c4',
    acc2: '#3fb8a8',
    onAcc: '#05211e',
    hues: { ...soft, green: '#5fd4c4', mint: '#a4e6d8', grey: '#8ea6a8' }
  },
  // neutral graphite and peach
  clay: {
    bg: '#1b1c1f',
    el: '#222327',
    surface: '#2b2d32',
    s2: '#373940',
    s3: '#464951',
    sel: '#62666f',
    text: '#f2f2f4',
    line: '#9a9da8',
    acc: '#ffab8f',
    acc2: '#f08c6c',
    onAcc: '#2c1108',
    hues: { ...soft, orange: '#f5b15b' }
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
          'on-green': p.onAcc,
          ...(p.fat ? { 'fat-line': p.fat } : {}),
          heart: p.hues.pink,
          brand: p.acc,
          'brand-word': p.text
        }
      } satisfies Skin
    ])
  ) as Record<TrialName, Skin>
}
