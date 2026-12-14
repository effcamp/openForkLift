import { describe, expect, it } from 'vitest'
import {
  canonicalBarcode,
  digitsOnly,
  expandUpcE,
  formatOf,
  isValidGtin,
  novaOf,
  nutriScoreOf
} from './food-barcode.ts'

describe('barcodes', () => {
  it('checks the check digit', () => {
    expect(isValidGtin('3017620422003')).toBe(true)
    expect(isValidGtin('3017620422004')).toBe(false)
    expect(isValidGtin('96385074')).toBe(true)
    expect(isValidGtin('12345')).toBe(false)
  })
  it('spells a code one way: EAN-13 as it is, UPC-A with a 0 in front, EAN-8 unpadded', () => {
    expect(canonicalBarcode('3017620422003')).toBe('3017620422003')
    expect(canonicalBarcode('3017 6204-22003')).toBe('3017620422003')
    expect(canonicalBarcode('036000291452')).toBe('0036000291452')
    expect(canonicalBarcode('00036000291452')).toBe('0036000291452')
    expect(canonicalBarcode('96385074')).toBe('96385074')
  })
  it('writes a UPC-E out as its UPC-A', () => {
    expect(expandUpcE('04252614')).toBe('042100005264')
    expect(canonicalBarcode('04252614', 'upc_e')).toBe('0042100005264')
    expect(expandUpcE('24252614')).toBeNull()
  })
  it('refuses what cannot be a food barcode', () => {
    expect(canonicalBarcode('')).toBeNull()
    expect(canonicalBarcode('1234567')).toBeNull()
    expect(canonicalBarcode('3017620422004')).toBeNull()
    expect(canonicalBarcode('abc3017620422003')).toBeNull()
    expect(canonicalBarcode('13017620422003')).toBeNull()
  })
  it('turns the scanner format into the server hint', () => {
    expect(formatOf('ean13')).toBe('ean_13')
    expect(formatOf('EAN_8')).toBe('ean_8')
    expect(formatOf('upca')).toBe('upc_a')
    expect(formatOf('upce')).toBe('upc_e')
    expect(formatOf('qrcode')).toBe('unknown')
    expect(formatOf(undefined)).toBe('unknown')
  })
  it('keeps the digits of typed input', () => {
    expect(digitsOnly(' 301 762-0422003x')).toBe('3017620422003')
  })
})

describe('Nutri-Score and NOVA', () => {
  it('reads a letter a to e and a group 1 to 4', () => {
    expect(nutriScoreOf({ nutriscore: 'E' })).toBe('e')
    expect(nutriScoreOf({ nutriscore: 'unknown' })).toBeNull()
    expect(nutriScoreOf({})).toBeNull()
    expect(nutriScoreOf(null)).toBeNull()
    expect(novaOf({ nova: 4 })).toBe(4)
    expect(novaOf({ nova: '2' })).toBe(2)
    expect(novaOf({ nova: 5 })).toBeNull()
    expect(novaOf(undefined)).toBeNull()
  })
})
