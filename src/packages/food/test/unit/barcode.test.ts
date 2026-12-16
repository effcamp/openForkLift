import { describe, expect, it } from 'vitest'
import { allBarcodeKeys, expandUpcE, gtinCheckDigit, isValidGtin, normalizeBarcode } from '@forklift/contract/food/barcode'

describe('GTIN check digits', () => {
  it('computes and validates check digits', () => {
    expect(gtinCheckDigit('400638133393')).toBe(1)
    expect(isValidGtin('4006381333931')).toBe(true)
    expect(isValidGtin('4006381333932')).toBe(false)
    expect(isValidGtin('96385074')).toBe(true) // EAN-8
    expect(isValidGtin('036000291452')).toBe(true) // UPC-A
    expect(isValidGtin('abc')).toBe(false)
  })
})

describe('normalizeBarcode', () => {
  it('keeps EAN-13 as is', () => {
    expect(normalizeBarcode('4006381333931')).toEqual({ canonical: '4006381333931', format: 'ean_13', aliases: [] })
  })
  it('pads UPC-A to 13 digits and keeps the 12-digit alias', () => {
    const n = normalizeBarcode('036000291452')!
    expect(n.canonical).toBe('0036000291452')
    expect(n.format).toBe('upc_a')
    expect(allBarcodeKeys(n)).toContain('036000291452')
  })
  it('never pads EAN-8 into EAN-13', () => {
    const n = normalizeBarcode('96385074')!
    expect(n.canonical).toBe('96385074')
    expect(n.format).toBe('ean_8')
  })
  it('expands UPC-E', () => {
    expect(expandUpcE('04252614')).toBe('042100005264')
    expect(expandUpcE('24252614')).toBeNull()
    const n = normalizeBarcode('04252614', 'upc_e')!
    expect(n.canonical).toBe('0042100005264')
    expect(n.format).toBe('upc_e')
  })
  it('strips spaces and dashes, accepts GTIN-14 with a leading zero', () => {
    expect(normalizeBarcode('4 006381 333931')?.canonical).toBe('4006381333931')
    expect(normalizeBarcode('04006381333931')?.canonical).toBe('4006381333931')
  })
  it('rejects garbage and bad check digits', () => {
    expect(normalizeBarcode('12345')).toBeNull()
    expect(normalizeBarcode('4006381333932')).toBeNull()
    expect(normalizeBarcode('hello world')).toBeNull()
  })
})
