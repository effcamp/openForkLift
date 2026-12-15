// lib/scan.ts in the app: the scan goes to the app's own CodeScanner plugin (zxing-cpp,
// CodeScannerPlugin.java), never to Google's ML Kit. A closed scanner is a back-out, not an error.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const cs = vi.hoisted(() => ({ supported: true, answer: null, error: null, calls: [] }))
vi.mock('./mobile.ts', () => ({ MOBILE: true }))
vi.mock('@capacitor/core', () => ({
  registerPlugin: name => {
    cs.calls.push('register:' + name)
    return {
      isSupported: async () => ({ supported: cs.supported }),
      scan: async opts => { cs.calls.push('scan'); cs.opts = opts; if (cs.error) throw cs.error; return cs.answer },
    }
  },
}))

import { scanCode, webScanner, importCodeFromImage } from './scan.ts'

beforeEach(() => { cs.supported = true; cs.answer = null; cs.error = null })

describe('scanCode in the app', () => {
  it('uses the CodeScanner plugin and folds the format', async () => {
    cs.answer = { barcodes: [{ rawValue: 'MEMBER-1', format: 'QR_CODE' }] }
    expect(await scanCode()).toEqual({ value: 'MEMBER-1', fmt: 'qrcode' })
    expect(cs.calls).toContain('register:CodeScanner')
    cs.answer = { barcodes: [{ rawValue: '5901234123457', format: 'EAN_13' }] }
    expect(await scanCode()).toEqual({ value: '5901234123457', fmt: 'ean13' })
  })
  it('asks only for the formats given (food barcodes), else for every check-in kind', async () => {
    cs.answer = { barcodes: [{ rawValue: '0042100005264', format: 'UPC_E' }] }
    expect(await scanCode({ formats: ['EAN_13', 'UPC_E'] })).toEqual({ value: '0042100005264', fmt: 'upce' })
    expect(cs.opts).toEqual({ formats: ['EAN_13', 'UPC_E'] })
    await scanCode()
    expect(cs.opts).toBeUndefined()
  })
  it('a closed scanner is null, not an error', async () => {
    cs.error = new Error('scan canceled.')
    expect(await scanCode()).toBeNull()
    cs.error = null
    cs.answer = { barcodes: [] }
    expect(await scanCode()).toBeNull()
  })
  it('a refused camera and a phone without one are said so', async () => {
    cs.error = new Error('camera permission denied')
    await expect(scanCode()).rejects.toThrow('permission-denied')
    cs.supported = false
    await expect(scanCode()).rejects.toThrow('unsupported')
  })
  it('every build of the app scans natively; a photo is decoded in the page', async () => {
    expect(await webScanner()).toBe(false)
    expect(await importCodeFromImage(null)).toBeNull()
  })
})
