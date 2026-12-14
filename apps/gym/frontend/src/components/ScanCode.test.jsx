// @vitest-environment happy-dom
// Plan > Scan a QR code: a scan goes where a tap on the same link would go.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ toasts: [], imports: [], confirms: [], routine: [], tags: [], opened: [], web: true, scanned: null, sheets: [] }))

vi.mock('../store/useStore.js', () => {
  const useStore = sel => sel({ S: { unit: 'kg' } })
  useStore.getState = () => ({ S: { unit: 'kg' }, config: {} })
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const ui = { toast: msg => m.toasts.push(msg), openSheet: r => { m.sheets.push(r); return { close: () => {} } } }
  const useUI = sel => (sel ? sel(ui) : ui)
  useUI.getState = () => ui
  return { useUI }
})
vi.mock('./RoutineShare.jsx', () => ({ openRoutinePayload: async p => { m.routine.push(p); return true } }))
vi.mock('../lib/scan.js', () => ({ webScanner: async () => m.web, scanCode: async () => { if (m.scanned instanceof Error) throw m.scanned; return m.scanned } }))

import { handleScannedText, scanQrCode } from './ScanCode.jsx'

beforeEach(() => {
  Object.assign(m, { toasts: [], imports: [], confirms: [], routine: [], tags: [], opened: [], web: true, scanned: null, sheets: [] })
  vi.spyOn(window, 'open').mockImplementation(url => { m.opened.push(url); return null })
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('a scanned code goes to its handler', () => {
  it('a friend’s routine link opens its preview', async () => {
    expect((await handleScannedText('https://gym.example.com/#/r/1.j.e30')).kind).toBe('routine-link')
    expect(m.routine).toEqual(['1.j.e30'])
  })

  it('an old NFC sticker link is just text now', async () => {
    await handleScannedText('https://opengym.ch/nfc?do=start')
    expect(m.toasts).toEqual(['That’s not a ForkLift code: https://opengym.ch/nfc?do=start'])
  })

  it('anything else is shown back, not acted on', async () => {
    await handleScannedText('WIFI:S:gym;T:WPA;P:hunter2;;')
    expect(m.toasts).toEqual(['That’s not a ForkLift code: WIFI:S:gym;T:WPA;P:hunter2;;'])
    expect(m.routine.length + m.tags.length + m.imports.length).toBe(0)
  })

  it('an upstream routines-library page is just text now', async () => {
    await handleScannedText('https://opengym.ch/routines/bar-and-floor/#copy')
    expect(m.toasts).toEqual(['That’s not a ForkLift code: https://opengym.ch/routines/bar-and-floor/#copy'])
    expect(m.routine).toEqual([])
  })

  it('the web: the browser camera sheet, then the same routing', async () => {
    await scanQrCode()
    expect(m.sheets).toHaveLength(1)
    const el = m.sheets[0](() => {})
    await el.props.onFound({ value: 'https://gym.example.com/#/r/1.j.e30', fmt: 'qrcode' })
    await new Promise(r => setTimeout(r, 0))
    expect(m.routine).toEqual(['1.j.e30'])
  })

  it('the phone app: its own scanner, and a back-out does nothing', async () => {
    m.web = false
    m.scanned = { value: 'forklift://r#1.j.e30', fmt: 'qrcode' }
    await scanQrCode()
    expect(m.routine).toEqual(['1.j.e30'])
    m.scanned = null
    await scanQrCode()
    expect(m.toasts).toEqual([])
  })

})
