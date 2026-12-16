// Barcodes on food: what the barcode screen (views/FoodBarcode.tsx) and a food's own barcode
// (views/OwnFood.tsx) need besides the GTIN rules they share with the server.
import { normalizeBarcode, type BarcodeFormat } from '@forklift/contract/food/barcode'

/** The scanner formats a food barcode comes in (CodeScannerPlugin.java names them like this). */
export const FOOD_SCAN_FORMATS = ['EAN_13', 'EAN_8', 'UPC_A', 'UPC_E']

/**
 * The one spelling of a code: UPC-A and EAN-13 (and a GTIN-14 that starts with 0) become 13
 * digits, UPC-E is written out first, EAN-8 stays 8 digits (its own number space). Null for
 * anything that is not a valid EAN or UPC.
 */
export const canonicalBarcode = (raw: string, hint?: BarcodeFormat): string | null =>
  normalizeBarcode(raw, hint)?.canonical ?? null

/** The scanner's format token (lib/qr.ts normalizeFmt: 'ean13', 'upce', ...) as the server's hint. */
export function formatOf(fmt: string | null | undefined): BarcodeFormat {
  const s = String(fmt ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
  if (s === 'ean13') return 'ean_13'
  if (s === 'ean8') return 'ean_8'
  if (s === 'upca') return 'upc_a'
  if (s === 'upce') return 'upc_e'
  return 'unknown'
}

/** What is left of typed input once everything but digits is gone. */
export const digitsOnly = (s: string): string => s.replace(/\D/g, '')

/** Nutri-Score as a lower-case letter a to e, or null. */
export function nutriScoreOf(scores: { nutriscore?: unknown } | null | undefined): 'a' | 'b' | 'c' | 'd' | 'e' | null {
  const s = typeof scores?.nutriscore === 'string' ? scores.nutriscore.trim().toLowerCase() : ''
  return s === 'a' || s === 'b' || s === 'c' || s === 'd' || s === 'e' ? s : null
}

/** NOVA group 1 to 4, or null. */
export function novaOf(scores: { nova?: unknown } | null | undefined): 1 | 2 | 3 | 4 | null {
  const n = Number(scores?.nova)
  return n === 1 || n === 2 || n === 3 || n === 4 ? n : null
}
