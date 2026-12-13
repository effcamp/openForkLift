// The apps' own barcode scanner (OnScanPlugin on Android and on the iPhone, under the name
// "BarcodeScanner"): a full-screen native camera with its own frame, opened by BarcodeScanner.tsx
// inside the app. The code is read on the phone (zxing-cpp on Android, iOS itself on the iPhone),
// and nothing about a scan leaves it: no Google ML Kit, which sends usage logs to Google.
import { callNative, hasPlugin } from './native'
import type { BarcodeFormat } from '@/lib/barcode'

/** The plugin's names for the four codes on food packages. */
export const NATIVE_SCAN_FORMATS = ['EAN_13', 'EAN_8', 'UPC_A', 'UPC_E'] as const

export const nativeScanAvailable = () => hasPlugin('BarcodeScanner')

/** The plugin's "EAN_13" is the scanner's "ean_13"; anything else is left to normalizeBarcode. */
export function fromNativeFormat(format: string | undefined): BarcodeFormat {
  const f = (format ?? '').toLowerCase()
  return (['ean_13', 'ean_8', 'upc_a', 'upc_e'].includes(f) ? f : 'unknown') as BarcodeFormat
}

/** The person closed the scanner: not an error to show. */
export const scanCancelled = (e: unknown) => /cancel/i.test(e instanceof Error ? e.message : String(e))

/** Opens the native scanner; the first code it reads, or null when nothing was read. */
export async function scanNative(): Promise<{ code: string; format: BarcodeFormat } | null> {
  const r = await callNative<{ barcodes?: { rawValue?: string; format?: string }[] }>('BarcodeScanner', 'scan', { formats: NATIVE_SCAN_FORMATS })
  const b = r.barcodes?.find((x) => x.rawValue)
  return b?.rawValue ? { code: b.rawValue, format: fromNativeFormat(b.format) } : null
}
