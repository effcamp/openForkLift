// Capturing a gym check-in code (see views/CheckIn.tsx). Three ways in:
//   1. type it            — no plugin, handled entirely in the view
//   2. import a photo      — importCodeFromImage(file): decode a picture the user already has
//   3. scan with camera    — scanCode(): the app's own camera screen (app build); in a browser
//                            the view opens components/CameraScan.tsx instead
//
// The app build (MOBILE, every Android channel) scans with its own CodeScanner plugin
// (android/.../CodeScannerPlugin.java, ScanActivity.java): CameraX and zxing-cpp, open source and
// inside the app, so neither the pictures nor anything about a scan leave the phone. Google's ML
// Kit scanner, which it replaced, was closed source and sent usage logs to Google. Photo import
// goes through lib/scan-web.ts everywhere (BarcodeDetector where the browser has one, jsQR and
// lib/barcode.ts otherwise): it decodes the picture in the page, no plugin needed.
//
// What comes back is a normalized { value, fmt } (or null when the user cancels / nothing was
// found). `value` is the code's machine-readable content; `fmt` is a lower-cased symbology token
// matching lib/qr.ts's normalizeFmt. The caller checks canRenderFmt(fmt) before saving — we can
// read many barcode kinds but only redraw QR and a few 1D ones, so any other code is reported and
// refused there, not silently stored.
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { MOBILE } from './mobile.ts'
import { normalizeFmt } from './qr.ts'

interface Barcode {
  rawValue?: string
  displayValue?: string
  format?: string
}
interface CodeScannerPlugin {
  isSupported(): Promise<{ supported: boolean }>
  scan(o?: { formats: string[] }): Promise<{ barcodes?: Barcode[] }>
  /** Stays open for one code after the other; resolves once it is closed. */
  scanMany(o: { formats: string[]; done: string; hint: string }): Promise<void>
  /** What it says about the last code. */
  card(c: ScanCard): Promise<void>
  close(): Promise<void>
  addListener(event: 'scanned', f: (b: Barcode) => void): Promise<PluginListenerHandle>
  addListener(event: 'pressed', f: (b: { id: string }) => void): Promise<PluginListenerHandle>
}
/** The card under the camera while things are scanned one after the other (ScanActivity.java). */
export interface ScanCard {
  title: string
  text: string
  /** the buttons on it; what was pressed comes back as `pressed` */
  buttons: { id: string; label: string }[]
  /** how many there are so far, beside the button that ends it */
  tally: string
}
/** A scanned code and its format, as lib/qr.ts names formats. */
export interface ScannedCode {
  value: string
  fmt: ReturnType<typeof normalizeFmt>
}

const CodeScanner = registerPlugin<CodeScannerPlugin>('CodeScanner')

/** True where scanning goes the browser's way (CameraScan + lib/scan-web.ts): the web. Every
 *  build of the app has its own scanner. */
export async function webScanner(): Promise<boolean> {
  return !MOBILE
}

// A found barcode → our stored shape: the machine-readable rawValue (what a turnstile actually
// reads) and the format folded to our token.
function toCode(barcode: Barcode | null | undefined): ScannedCode | null {
  if (!barcode) return null
  const value = barcode.rawValue || barcode.displayValue || ''
  if (!value) return null
  return { value, fmt: normalizeFmt(barcode.format) }
}

// The scanner reports a closed screen as an error with "cancel" in it: not an error to show.
const messageOf = (e: unknown): unknown => (e as { message?: unknown } | null)?.message
const cancelled = (e: unknown): boolean => /cancel/i.test(String((e && messageOf(e)) || e))

// Live camera scan: the app's own full-screen scanner, which asks for the camera itself. Returns
// the first code found, or null if the user backed out. Throws 'unsupported' without a camera and
// 'permission-denied' when the camera was refused, so the caller can explain why. `formats` narrows
// what it looks for (CodeScannerPlugin.java names, e.g. ['EAN_13', 'UPC_E'] for food); without it,
// the check-in code kinds.
export async function scanCode({ formats }: { formats?: string[] } = {}): Promise<ScannedCode | null> {
  if (!MOBILE) throw new Error('Scanning is only available in the app')
  const { supported } = await CodeScanner.isSupported()
  if (!supported) throw new Error('unsupported')
  try {
    const { barcodes } = await CodeScanner.scan(formats ? { formats } : undefined)
    return barcodes?.length ? toCode(barcodes[0]) : null
  } catch (e) {
    if (cancelled(e)) return null
    throw failed(e)
  }
}

const failed = (e: unknown): unknown =>
  /permission/i.test(String(e && messageOf(e))) ? new Error('permission-denied', { cause: e }) : e

/**
 * Scans one code after the other without leaving the camera, until the person is done or `close` is
 * called. `on` gets what says something on the scanner's card, and answers what a code or a button does.
 */
export async function scanMany(
  o: { formats: string[]; done: string; hint: string },
  on: (
    say: (c: ScanCard) => void,
    close: () => void
  ) => {
    scanned: (c: ScannedCode) => void
    pressed: (id: string) => void
  }
): Promise<void> {
  if (!(await CodeScanner.isSupported()).supported) throw new Error('unsupported')
  const h = on(
    c => void CodeScanner.card(c).catch(() => {}), // closed meanwhile
    () => void CodeScanner.close().catch(() => {})
  )
  const listening = await Promise.all([
    CodeScanner.addListener('scanned', b => {
      const c = toCode(b)
      if (c) h.scanned(c)
    }),
    CodeScanner.addListener('pressed', b => h.pressed(b.id))
  ])
  try {
    await CodeScanner.scanMany(o)
  } catch (e) {
    if (!cancelled(e)) throw failed(e)
  } finally {
    for (const l of listening) void l.remove()
  }
}

// Decode a code out of an image the user picked, in the page (lib/scan-web.ts). Returns the first
// code, or null if none was found.
export async function importCodeFromImage(file: File | Blob | null | undefined) {
  if (!file) return null
  return (await import('./scan-web.ts')).importCodeFromImageWeb(file)
}
