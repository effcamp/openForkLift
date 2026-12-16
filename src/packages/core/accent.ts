// The accent colour's old profile fields, openGym's. The accent a person picks now is `themeAccent`
// (src/packages/theme lookOf), a field of its own so an old choice does not come back by itself;
// nothing reads `accent` or `accentCustom` any more. Older copies and upstream backups may still
// carry them; they are cleaned here (sanitizeAccent) so a stored value is never junk, and otherwise
// left alone.

/** What the accent fields of a profile may hold. */
export interface AccentState {
  accent?: unknown
  accentCustom?: unknown
}

const DEFAULT_ACCENT = 'lime'
const HEX = /^#[0-9a-f]{6}$/i
// What a stored `accent` may be at all: a short lowercase word.
const KEY = /^[a-z][a-z0-9-]{0,23}$/

/** '#rrggbb' in lowercase, or null for anything else ('#abc', 'red', 'url(…)', a number). */
export function cleanHex(v: unknown): string | null {
  return typeof v === 'string' && HEX.test(v.trim()) ? v.trim().toLowerCase() : null
}

/**
 * A copy's accent fields made safe, in place: a malformed `accentCustom` is dropped and an
 * `accent` that is not even a word goes back to the old default. Returns the copy.
 */
export function sanitizeAccent<S>(s: S): S {
  if (!s || typeof s !== 'object') return s
  const o = s as AccentState
  if ('accentCustom' in o) {
    const hex = cleanHex(o.accentCustom)
    if (hex) o.accentCustom = hex
    else delete o.accentCustom
  }
  if ('accent' in o && !(typeof o.accent === 'string' && KEY.test(o.accent))) o.accent = DEFAULT_ACCENT
  return s
}
