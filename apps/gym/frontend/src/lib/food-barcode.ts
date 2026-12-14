// Barcodes on food: the rules the barcode screen (views/FoodBarcode.tsx) and a food's own barcode
// (views/OwnFood.tsx) follow. The GTIN rules are nutrition's lib/barcode.ts, which the server runs
// again for every lookup; here they only spare a request for a code that cannot be one.

/** The code kinds nutrition's barcode route takes as a hint (`?format=`). */
export type BarcodeFormat = 'ean_13' | 'ean_8' | 'upc_a' | 'upc_e' | 'unknown'

/** The scanner formats a food barcode comes in (CodeScannerPlugin.java names them like this). */
export const FOOD_SCAN_FORMATS = ['EAN_13', 'EAN_8', 'UPC_A', 'UPC_E']

export function gtinCheckDigit(body: string): number {
  let sum = 0
  for (let i = 0; i < body.length; i++) {
    const digit = body.charCodeAt(body.length - 1 - i) - 48
    sum += digit * (i % 2 === 0 ? 3 : 1)
  }
  return (10 - (sum % 10)) % 10
}

export function isValidGtin(code: string): boolean {
  if (!/^\d+$/.test(code) || ![8, 12, 13, 14].includes(code.length)) return false
  return gtinCheckDigit(code.slice(0, -1)) === Number(code.at(-1))
}

/** An 8-digit UPC-E (number system, 6 digits, check digit) written out as its 12-digit UPC-A. */
export function expandUpcE(upce: string): string | null {
  if (!/^[01]\d{7}$/.test(upce)) return null
  const ns = upce.charAt(0)
  const d = upce.slice(1, 7)
  const check = upce.charAt(7)
  const last = d.charAt(5)
  let body: string
  if (last <= '2') body = d.slice(0, 2) + last + '0000' + d.slice(2, 5)
  else if (last === '3') body = d.slice(0, 3) + '00000' + d.slice(3, 5)
  else if (last === '4') body = d.slice(0, 4) + '00000' + d.charAt(4)
  else body = d.slice(0, 5) + '0000' + last
  const upca = ns + body + check
  return isValidGtin(upca) ? upca : null
}

/**
 * The one spelling of a code: UPC-A and EAN-13 (and a GTIN-14 that starts with 0) become 13
 * digits, UPC-E is written out first, EAN-8 stays 8 digits (its own number space). Null for
 * anything that is not a valid EAN or UPC.
 */
export function canonicalBarcode(raw: string, hint?: BarcodeFormat): string | null {
  const digits = raw.replace(/[\s-]/g, '')
  if (!/^\d{8,14}$/.test(digits)) return null
  if (digits.length === 8) {
    if (hint === 'upc_e' || (hint !== 'ean_8' && !isValidGtin(digits))) {
      const upca = expandUpcE(digits)
      return upca ? '0' + upca : null
    }
    return isValidGtin(digits) ? digits : null
  }
  if (digits.length === 12) return isValidGtin(digits) ? '0' + digits : null
  if (digits.length === 13) return isValidGtin(digits) ? digits : null
  if (digits.length === 14)
    return isValidGtin(digits) && digits.startsWith('0') ? canonicalBarcode(digits.slice(1)) : null
  return null
}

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
