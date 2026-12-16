// Page-side code decoding for the gym check-in — the PWA half of lib/scan.ts, and the app's photo
// import. The app's live camera scan is native (zxing-cpp); here in a browser tab (installed PWA on a phone, most often) we do
// it ourselves: draw the source — an uploaded photo or a live <video> frame — onto an offscreen
// canvas and decode the pixels.
//
// Decoders, tried in order:
//   1. BarcodeDetector — the browser's own (Chrome/Edge on Android, Samsung Internet). Native
//      speed and quality when it exists; asked for QR and the 1D formats we can redraw.
//   2. jsQR (Apache-2.0, see NOTICE.md) — pure JS QR, works everywhere including iOS Safari,
//      which has no BarcodeDetector. Loaded with a dynamic import so it only ships when someone
//      scans.
//   3. lib/barcode.ts — our own 1D reader, for the same browsers jsQR covers.
//
// decodeImageData is the pure core (pixels in, string out) and is what the unit test exercises;
// decodeSource wraps it with the canvas plumbing the browser paths need.
import { normalizeFmt } from './qr.ts'
import { decodeBarcodeImage } from './barcode.ts'
import type JsQr from 'jsqr'

/** What the reader takes: an ImageData, or anything shaped like one. */
export interface Pixels {
  data: Uint8ClampedArray
  width: number
  height: number
}
/** A code read off an image. */
export interface ScanHit {
  value: string
  fmt: string
}
// The browser's own reader, where it has one (not in every lib.dom yet).
interface Detector {
  detect(source: CanvasImageSource): Promise<{ rawValue?: string; format?: string }[] | null | undefined>
}
declare const BarcodeDetector: (new (o: { formats: string[] }) => Detector) | undefined
/** Something with pixels to draw: a video frame, an image, a bitmap. */
type Source = CanvasImageSource & {
  videoWidth?: number
  naturalWidth?: number
  width?: number | SVGAnimatedLength
  videoHeight?: number
  naturalHeight?: number
  height?: number | SVGAnimatedLength
  close?: () => void
}

let _jsqr: typeof JsQr | null = null
async function loadJsQr(): Promise<typeof JsQr> {
  _jsqr ??= (await import('jsqr')).default
  return _jsqr
}

let _detector: Detector | false | null = null
function nativeDetector(): Detector | false {
  if (_detector !== null) return _detector
  try {
    _detector =
      typeof BarcodeDetector === 'function'
        ? new BarcodeDetector({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'upc_a', 'upc_e'] })
        : false
  } catch {
    _detector = false
  }
  return _detector
}

// { data, width, height } (an ImageData or anything shaped like one) → { value, fmt } | null.
// jsQR, then our 1D reader; the native detector wants a drawable, not raw pixels, so it lives
// in decodeSource.
export async function decodeImageData(img: Pixels | null | undefined): Promise<ScanHit | null> {
  if (!img || !img.data || !img.width || !img.height) return null
  const jsQR = await loadJsQr()
  const hit = jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' })
  return hit && hit.data ? { value: hit.data, fmt: 'qrcode' } : decodeBarcodeImage(img)
}

// Decode from anything drawImage accepts: <video>, <img>, ImageBitmap, canvas. The source is
// scaled down to at most `max` px on its long edge — plenty for a QR, and it keeps jsQR fast
// enough to run on every few video frames on a phone. A still photo gets more pixels (PHOTO_MAX):
// the thin bars of a 1D code on a card that fills only part of the shot need them. Reuses one
// canvas across calls.
const MAX = 800,
  PHOTO_MAX = 1600
let _canvas: HTMLCanvasElement | null = null
const size = (v: unknown): number => (typeof v === 'number' ? v : 0)
export async function decodeSource(source: Source, max = MAX): Promise<ScanHit | null> {
  const sw = source.videoWidth || source.naturalWidth || size(source.width) || 0
  const sh = source.videoHeight || source.naturalHeight || size(source.height) || 0
  if (!sw || !sh) return null
  const k = Math.min(1, max / Math.max(sw, sh))
  const w = Math.max(1, Math.round(sw * k)),
    h = Math.max(1, Math.round(sh * k))
  _canvas ??= document.createElement('canvas')
  _canvas.width = w
  _canvas.height = h
  // A 2D context is always there for a canvas of our own.
  const ctx = _canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
  ctx.drawImage(source, 0, 0, w, h)

  const det = nativeDetector()
  if (det) {
    try {
      const found = await det.detect(_canvas)
      const b = found && found.find(x => x.rawValue)
      if (b?.rawValue) return { value: b.rawValue, fmt: normalizeFmt(b.format) || 'qrcode' }
    } catch {
      /* fall through to jsQR */
    }
  }
  return decodeImageData(ctx.getImageData(0, 0, w, h))
}

// A picked File → { value, fmt } | null. createImageBitmap honours EXIF orientation where the
// browser supports it, which matters for photos of a card taken in portrait.
export async function importCodeFromImageWeb(file: Blob | null | undefined): Promise<ScanHit | null> {
  if (!file) return null
  let bmp: Source
  if (typeof createImageBitmap === 'function') {
    bmp = await createImageBitmap(file)
  } else {
    bmp = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => reject(new Error('bad image'))
      img.src = URL.createObjectURL(file)
    })
  }
  try {
    return await decodeSource(bmp, PHOTO_MAX)
  } finally {
    if (bmp.close) bmp.close()
  }
}
