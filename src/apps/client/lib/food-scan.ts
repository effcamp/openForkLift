// Scanning a food barcode with the app's own scanner (lib/scan.ts: CodeScannerPlugin, zxing-cpp,
// nothing leaves the phone). On the web there is no plugin: the barcode screen takes a typed code.
import { importCodeFromImage, scanCode } from './scan.ts'
import { MOBILE } from './mobile.ts'
import { t } from '@forklift/core/i18n'
import type { BarcodeFormat } from '@forklift/contract/food/barcode'
import { FOOD_SCAN_FORMATS, formatOf } from './food-barcode.ts'

/** Whether this build has a camera scanner (the app); the web types the code. */
export const canScan = (): boolean => MOBILE

/** Scans one food barcode. Null when the scanner was closed; throws a message a person can read. */
export async function scanFoodBarcode(): Promise<{ code: string; format: BarcodeFormat } | null> {
  try {
    const found = (await scanCode({ formats: FOOD_SCAN_FORMATS })) as { value: string; fmt: string } | null
    return found ? { code: found.value, format: formatOf(found.fmt) } : null
  } catch (e) {
    throw scannerError(e)
  }
}
/** Why the scanner did not start, in words. */
export function scannerError(e: unknown): Error {
  const m = String((e as Error)?.message)
  if (m === 'permission-denied') return new Error(t('Camera permission is needed to scan. Enable it in Settings.'))
  if (m === 'unsupported') return new Error(t('Scanning is not available on this device.'))
  return new Error(t('Could not start the scanner'))
}

/** The food barcode in a picture from the gallery, or null without one. */
export async function foodBarcodeIn(picture: File): Promise<{ code: string; format: BarcodeFormat } | null> {
  const found = await importCodeFromImage(picture)
  if (!found || formatOf(found.fmt) === 'unknown') return null
  return { code: found.value, format: formatOf(found.fmt) }
}

/** Where a barcode's screen is, keeping the day and meal the add flow was opened for, the recipe
 *  it finds an ingredient for (lib/recipe-draft.ts), or the pantry it goes into (`to`, `tab`: lib/food-tabs.ts). */
export function barcodePath(
  code: string | null,
  ctx: {
    date?: string | null
    meal?: string | null
    format?: string | null
    for?: string | null
    to?: string | null
    tab?: string | null
  }
): string {
  const q = new URLSearchParams()
  if (ctx.date) q.set('date', ctx.date)
  if (ctx.meal) q.set('meal', ctx.meal)
  if (ctx.for) q.set('for', ctx.for)
  if (ctx.to) q.set('to', ctx.to)
  if (ctx.tab) q.set('tab', ctx.tab)
  if (ctx.format && ctx.format !== 'unknown') q.set('format', ctx.format)
  const s = q.toString()
  return (code ? `/food/barcode/${encodeURIComponent(code)}` : '/food/barcode') + (s ? '?' + s : '')
}
