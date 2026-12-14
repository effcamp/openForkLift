import { describe, expect, it } from 'vitest'
import { canonicalBarcode, digitsOnly, expandUpcE, formatOf, isValidGtin, labelProblem, novaOf, nutriScoreOf, productFromLabel, type LabelForm } from './food-barcode.ts'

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

const form = (p: Partial<LabelForm> = {}): LabelForm => ({
  name: 'Oat drink', brand: '', barcode: '', basisUnit: 'g', per: '100', values: { energy: 400 },
  servingLabel: '', servingSize: null, packageSize: null, ...p,
})

describe('a product from its label', () => {
  it('needs a name, the energy, a serving size for per-serving values and a valid barcode', () => {
    expect(labelProblem(form())).toBeNull()
    expect(labelProblem(form({ name: '  ' }))).toBe('name')
    expect(labelProblem(form({ values: { energy: null } }))).toBe('energy')
    expect(labelProblem(form({ per: 'serving' }))).toBe('serving')
    expect(labelProblem(form({ per: 'serving', servingSize: 30 }))).toBeNull()
    expect(labelProblem(form({ barcode: '1234' }))).toBe('barcode')
    expect(labelProblem(form({ barcode: '3017620422003' }))).toBeNull()
  })
  it('keeps values per 100, turns salt into sodium and leaves what the label does not say out', () => {
    const p = productFromLabel(form({ brand: ' Acme ', barcode: '3017 620422003', values: { energy: 400, protein: 10, salt: 1, fat: null } }), 'serving')
    expect(p).toEqual({
      name: 'Oat drink', brand: 'Acme', barcode: '3017620422003', basisUnit: 'g',
      nutrients: { energy: 400, protein: 10, sodium: 400 }, servings: [], packageQuantity: null,
    })
  })
  it('works values per serving out per 100 and keeps the serving and the package', () => {
    const p = productFromLabel(form({ basisUnit: 'ml', per: 'serving', servingSize: 250, servingLabel: '', packageSize: 1000, values: { energy: 120, sugars: 7.5 } }), 'serving')
    expect(p.nutrients).toEqual({ energy: 48, sugars: 3 })
    expect(p.servings).toEqual([{ label: 'serving', quantity: 250, unit: 'ml' }])
    expect(p.packageQuantity).toBe(1000)
    expect(p.barcode).toBeNull()
    expect(p.brand).toBeNull()
  })
})
