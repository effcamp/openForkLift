// The accent colour (Settings, Look): the one colour spent on progress, active states and the
// primary action. Same idea and list as openGym's lib/accent.js, with lime (the family's logo
// green) as the default. Each accent has four shades per theme:
//   acc   fills and shapes (buttons, the switch, bars)
//   acc2  the same fill while pressed
//   on    text and icons on top of a fill
//   ink   the accent as words and thin icons on the page or a card
// `on` on `acc`, and `ink` on every background of its theme and on its own 16 % wash over them (a
// tinted button), reach 4.5:1 (WCAG AA for normal text). That is why a few inks are a shade lighter
// (dark) or deeper (light) than their fill;
// tests/unit/accent.test.ts measures it and checks that globals.css carries the same values.
export const ACCENT_IDS = ['lime', 'green', 'sky', 'orange', 'violet', 'pink', 'red', 'teal', 'gold'] as const
export type AccentId = (typeof ACCENT_IDS)[number]
export const DEFAULT_ACCENT: AccentId = 'lime'
/** where the choice is kept on the device, so the page has it before the account loads */
export const ACCENT_STORAGE_KEY = 'on-accent'

export interface AccentShade {
  acc: string
  acc2: string
  on: string
  ink: string
}

export const ACCENTS: Record<AccentId, { dark: AccentShade; light: AccentShade }> = {
  lime: { dark: { acc: '#a3e635', acc2: '#84cc16', on: '#0c0e12', ink: '#a3e635' }, light: { acc: '#65a30d', acc2: '#4d7c0f', on: '#0c0e12', ink: '#44700d' } },
  green: { dark: { acc: '#30d158', acc2: '#248a3d', on: '#000000', ink: '#30d158' }, light: { acc: '#34c759', acc2: '#248a3d', on: '#000000', ink: '#187533' } },
  sky: { dark: { acc: '#0a84ff', acc2: '#0060df', on: '#000000', ink: '#2c95ff' }, light: { acc: '#0062cc', acc2: '#004a99', on: '#ffffff', ink: '#005cc0' } },
  orange: { dark: { acc: '#ff9f0a', acc2: '#c76b00', on: '#000000', ink: '#ff9f0a' }, light: { acc: '#ff9500', acc2: '#c76b00', on: '#000000', ink: '#a14f00' } },
  violet: { dark: { acc: '#bf5af2', acc2: '#8944ab', on: '#000000', ink: '#c76ef4' }, light: { acc: '#8944ab', acc2: '#6b3587', on: '#ffffff', ink: '#8441a4' } },
  pink: { dark: { acc: '#ff375f', acc2: '#d70036', on: '#000000', ink: '#ff4f72' }, light: { acc: '#d4246f', acc2: '#a51c57', on: '#ffffff', ink: '#b21e5d' } },
  red: { dark: { acc: '#ff453a', acc2: '#d70015', on: '#000000', ink: '#ff584e' }, light: { acc: '#d70015', acc2: '#a80010', on: '#ffffff', ink: '#b90012' } },
  teal: { dark: { acc: '#40c8e0', acc2: '#0071a4', on: '#000000', ink: '#40c8e0' }, light: { acc: '#30b0c7', acc2: '#0071a4', on: '#000000', ink: '#006c9d' } },
  gold: { dark: { acc: '#ffd60a', acc2: '#b25000', on: '#000000', ink: '#ffd60a' }, light: { acc: '#ffcc00', acc2: '#e0b400', on: '#000000', ink: '#8f5e00' } },
}

/** A stored value made safe: a known accent, or the default for anything else (junk, a later accent). */
export function accentId(v: unknown): AccentId {
  return typeof v === 'string' && (ACCENT_IDS as readonly string[]).includes(v) ? (v as AccentId) : DEFAULT_ACCENT
}

// --- colour maths (sRGB, WCAG 2 relative luminance), as openGym ---
const lin = (v: number) => {
  v /= 255
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}
export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16)
  return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255)
}
/** WCAG contrast ratio of two '#rrggbb' colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const x = luminance(a)
  const y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** Puts the accent on the page root (globals.css does the rest) and remembers it on this device. */
export function applyAccent(value: unknown, doc: Document | undefined = typeof document === 'undefined' ? undefined : document) {
  const id = accentId(value)
  if (!doc) return id
  if (id === DEFAULT_ACCENT) doc.documentElement.removeAttribute('data-accent')
  else doc.documentElement.setAttribute('data-accent', id)
  try {
    localStorage.setItem(ACCENT_STORAGE_KEY, id)
  } catch {
    // private mode: the accent still applies once the account has loaded
  }
  return id
}

/** The accent blocks of globals.css, generated so the stylesheet and this list cannot drift apart. */
export function accentCss(): string {
  const vars = (s: AccentShade) => `--acc: ${s.acc}; --acc-2: ${s.acc2}; --on-acc: ${s.on}; --acc-ink: ${s.ink};`
  const ids = ACCENT_IDS.filter((id) => id !== DEFAULT_ACCENT)
  return [
    ...ids.map((id) => `:root[data-accent="${id}"] { ${vars(ACCENTS[id].dark)} }`),
    ...ids.map((id) => `:root[data-theme="light"][data-accent="${id}"] { ${vars(ACCENTS[id].light)} }`),
    '@media (prefers-color-scheme: light) {',
    ...ids.map((id) => `  :root:not([data-theme="dark"]):not([data-theme="light"])[data-accent="${id}"] { ${vars(ACCENTS[id].light)} }`),
    '}',
  ].join('\n')
}
