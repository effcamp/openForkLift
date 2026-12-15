// Settings → Look & Home → Motion (v1.4.5): the app's own switch, on top of the phone's; and the
// text size, which follows the phone's (ForkLift cut the app's own text size picker). Kept per
// device (localStorage), since a phone and a laptop want different sizes, and
// applied before the first render (start.tsx), so nothing jumps.
//
// Motion 'less' does what the system's "Reduce motion" does: every CSS animation and transition
// ends at once (the .reduce-motion rule in index.css), and every place in the app that asks
// matchMedia('(prefers-reduced-motion: reduce)') hears yes, which is how the swipes and the
// timers already decide. One switch, no second code path to forget.
// Text size scales the root font size: the type scale (--fs-* in index.css) is in rem.
//
// It follows the phone's own text size where the shell tells us (systemTextScale):
// Android's font scale and iOS Dynamic Type. The shells stop their WebView from scaling text by
// itself (Android's textZoom pinned to 100 in TextScalePlugin.java; a WKWebView never followed
// Dynamic Type for our own font), so the page does it once, here, and rem-based spacing grows with
// the words instead of only the glyphs. TEXT_SIZES is the span the phone's size is held to.
import { textOf } from './text.ts'

const KEY = 'gym_display'

// What the native shells put on window for the text size (and the page's matchMedia).
interface DisplayWindow {
  OpenGymText?: { scale?: () => unknown }
  __ogTextScale?: unknown
  matchMedia?: (q: string) => MediaQueryList
  document?: Document
  addEventListener?: (type: string, fn: () => void) => void
}
export interface DisplayPrefs {
  motion: 'system' | 'less'
  text: 'default'
}
export const TEXT_SIZES = { smallest: 0.82, small: 0.9, default: 1, large: 1.12, larger: 1.25, largest: 1.4 }
// What "Default" may become from the phone: the same span as the picks, so the layouts audited at
// Smallest and Largest hold for every phone. Android 14 goes up to 200 % and iOS's accessibility
// sizes past 300 %; those people get Largest, and the system's own zoom for the rest.
export const SYSTEM_MIN = 0.82
export const SYSTEM_MAX = 1.4
export const TEXT_SCALE_EVENT = 'opengym:text-scale'

/**
 * The phone's text size as a factor (1 = the platform's default), or 1 where nobody says (the web:
 * there the browser's own font size setting already moves the root size, which is in %).
 * Android: window.OpenGymText.scale(), live (TextScalePlugin.java). iOS: window.__ogTextScale, set
 * before the page runs and again when Dynamic Type changes (MainViewController.swift).
 */
export function systemTextScale(win: DisplayWindow | null | undefined = globalThis): number {
  let k: number | null = null
  try {
    const a = win?.OpenGymText
    if (a && typeof a.scale === 'function') k = Number(a.scale())
  } catch {
    /* the bridge went away */
  }
  if (!(k !== null && k > 0)) k = Number(win?.__ogTextScale)
  if (!(k > 0) || !Number.isFinite(k)) return 1
  return Math.min(SYSTEM_MAX, Math.max(SYSTEM_MIN, Math.round(k * 100) / 100))
}

/** Whether the shell tells us the phone's text size (then "Default" reads "Like the phone"). */
export function followsSystemText(win: DisplayWindow | null | undefined = globalThis): boolean {
  return typeof win?.OpenGymText?.scale === 'function' || Number(win?.__ogTextScale) > 0
}
const MOTIONS: readonly DisplayPrefs['motion'][] = ['system', 'less']
const QUERY = /prefers-reduced-motion\s*:\s*reduce/

export function readDisplay(): DisplayPrefs {
  let v: { motion?: unknown } | null = null
  try {
    v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { motion?: unknown } | null
  } catch {
    /* nothing saved, or no storage */
  }
  return {
    motion: MOTIONS.find(m => m === v?.motion) ?? 'system',
    // Always the phone's: Settings no longer offers a size of its own, so an old pick would be
    // one nobody could undo.
    text: 'default'
  }
}

let less = false
let patched = false
function patchMatchMedia(win: DisplayWindow | null | undefined): void {
  if (patched || typeof win?.matchMedia !== 'function') return
  patched = true
  const orig = win.matchMedia
  win.matchMedia = function (q: string) {
    const real = orig.call(win, q)
    if (!less || !QUERY.test(textOf(q))) return real
    // The same object with `matches` saying yes: listeners still work on the real one.
    return new Proxy(real, {
      get: (o, k) => {
        if (k === 'matches') return true
        const v: unknown = Reflect.get(o, k)
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(o) : v
      }
    })
  }
}

/** Applies a display choice to the page (and remembers it when `save`). */
export function applyDisplay(
  d: DisplayPrefs = readDisplay(),
  { save = false, win = globalThis }: { save?: boolean; win?: DisplayWindow } = {}
): DisplayPrefs {
  less = d.motion === 'less'
  patchMatchMedia(win)
  const root = win?.document?.documentElement
  if (root) {
    root.classList.toggle('reduce-motion', less)
    const k = systemTextScale(win)
    if (k === 1) root.style.removeProperty('font-size')
    else root.style.fontSize = Math.round(k * 100) + '%'
    // Larger and up, a row's worded value wraps instead of being cut off (index.css .text-big).
    root.classList.toggle('text-big', k >= TEXT_SIZES.larger)
    // For the few things that size themselves in px from JS (canvas charts): the same factor.
    root.style.setProperty('--text-k', String(k))
  }
  listenForSystem(win)
  if (save) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ motion: d.motion, text: 'default' }))
    } catch {
      /* private mode */
    }
  }
  return d
}

// The phone's size changed while the app was open (iOS posts an event, Android is asked again
// whenever the app comes back to the front): the app follows at once.
let listening = false
function listenForSystem(win: DisplayWindow): void {
  if (listening || typeof win?.addEventListener !== 'function') return
  listening = true
  const again = () => applyDisplay(readDisplay(), { win })
  win.addEventListener(TEXT_SCALE_EVENT, again)
  win.document?.addEventListener?.('visibilitychange', () => {
    if (win.document?.visibilityState === 'visible') again()
  })
}

/** For the tests. */
export function _resetDisplay(): void {
  less = false
  patched = false
  listening = false
}
