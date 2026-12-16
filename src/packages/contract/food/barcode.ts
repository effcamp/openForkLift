// GTIN handling for EAN-13, EAN-8, UPC-A and UPC-E: the server runs it for every lookup, the app to
// spare a request for a code that cannot be one.
//
// Canonical form: UPC-A and EAN-13 (and GTIN-14 with a leading 0) become 13 digits;
// UPC-E is expanded to UPC-A first. EAN-8 stays 8 digits: it is its own number space,
// so it must never be zero-padded into an EAN-13.

export type BarcodeFormat = 'ean_13' | 'ean_8' | 'upc_a' | 'upc_e' | 'unknown'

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

/** Expand an 8-digit UPC-E (number system + 6 digits + check) to 12-digit UPC-A. */
export function expandUpcE(upce: string): string | null {
  if (!/^[01]\d{7}$/.test(upce)) return null
  const ns = upce[0]
  const d = upce.slice(1, 7)
  const check = upce[7]
  const last = d.charAt(5)
  let body: string
  if (last <= '2') body = d.slice(0, 2) + last + '0000' + d.slice(2, 5)
  else if (last === '3') body = d.slice(0, 3) + '00000' + d.slice(3, 5)
  else if (last === '4') body = d.slice(0, 4) + '00000' + d[4]
  else body = d.slice(0, 5) + '0000' + last
  const upca = ns + body + check
  return isValidGtin(upca) ? upca : null
}

export interface NormalizedBarcode {
  canonical: string
  format: BarcodeFormat
  /** Other spellings of the same product to look up (e.g. the 12-digit UPC-A). */
  aliases: string[]
}

export function normalizeBarcode(raw: string, hint?: BarcodeFormat): NormalizedBarcode | null {
  const digits = raw.replace(/[\s-]/g, '')
  if (!/^\d{8,14}$/.test(digits)) return null

  if (digits.length === 8) {
    if (hint === 'upc_e' || (hint !== 'ean_8' && !isValidGtin(digits))) {
      const upca = expandUpcE(digits)
      if (upca) return { canonical: '0' + upca, format: 'upc_e', aliases: [upca, digits] }
      return null
    }
    if (!isValidGtin(digits)) return null
    const aliases: string[] = []
    const upca = expandUpcE(digits)
    if (upca && hint !== 'ean_8') aliases.push('0' + upca)
    return { canonical: digits, format: 'ean_8', aliases }
  }
  if (digits.length === 12) {
    if (!isValidGtin(digits)) return null
    return { canonical: '0' + digits, format: 'upc_a', aliases: [digits] }
  }
  if (digits.length === 13) {
    if (!isValidGtin(digits)) return null
    return {
      canonical: digits,
      format: digits.startsWith('0') ? 'upc_a' : 'ean_13',
      aliases: digits.startsWith('0') ? [digits.slice(1)] : []
    }
  }
  if (digits.length === 14) {
    if (!isValidGtin(digits) || !digits.startsWith('0')) return null
    return normalizeBarcode(digits.slice(1))
  }
  return null
}

export function allBarcodeKeys(n: NormalizedBarcode): string[] {
  return [...new Set([n.canonical, ...n.aliases])]
}
