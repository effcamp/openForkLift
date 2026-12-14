import { beforeEach, describe, expect, it, vi } from 'vitest'

const scan = vi.hoisted(() => ({ answer: null as unknown, error: null as Error | null, opts: undefined as unknown }))
vi.mock('./mobile.ts', () => ({ MOBILE: true }))
vi.mock('./scan.js', () => ({
  scanCode: async (opts: unknown) => {
    scan.opts = opts
    if (scan.error) throw scan.error
    return scan.answer
  }
}))

import { barcodePath, canScan, scanFoodBarcode } from './food-scan.ts'

beforeEach(() => {
  scan.answer = null
  scan.error = null
})

describe('scanning a food barcode', () => {
  it('asks the scanner for food barcodes only and hands back the code with its format', async () => {
    expect(canScan()).toBe(true)
    scan.answer = { value: '3017620422003', fmt: 'ean13' }
    expect(await scanFoodBarcode()).toEqual({ code: '3017620422003', format: 'ean_13' })
    expect(scan.opts).toEqual({ formats: ['EAN_13', 'EAN_8', 'UPC_A', 'UPC_E'] })
  })
  it('a closed scanner is null; a refused camera is said so', async () => {
    expect(await scanFoodBarcode()).toBeNull()
    scan.error = new Error('permission-denied')
    await expect(scanFoodBarcode()).rejects.toThrow('Camera permission is needed to scan. Enable it in Settings.')
    scan.error = new Error('boom')
    await expect(scanFoodBarcode()).rejects.toThrow('Could not start the scanner')
  })
})

describe('the barcode screen path', () => {
  it('keeps the day, the meal and a known format', () => {
    expect(barcodePath('3017620422003', { date: '2026-12-14', meal: 'lunch', format: 'ean_13' })).toBe(
      '/food/barcode/3017620422003?date=2026-12-14&meal=lunch&format=ean_13'
    )
    expect(barcodePath('3017620422003', { format: 'unknown' })).toBe('/food/barcode/3017620422003')
    expect(barcodePath(null, { date: '2026-12-14' })).toBe('/food/barcode?date=2026-12-14')
  })
})
