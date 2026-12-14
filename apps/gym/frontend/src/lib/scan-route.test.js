// Plan > Scan a QR code: what a scanned text is, and so which handler it goes to.
import { describe, it, expect } from 'vitest'
import { routeScannedText, shownText } from './scan-route.js'

describe('routing a scanned code', () => {
  it('sends a friend’s routine link to its preview', () => {
    expect(routeScannedText('https://gym.example.com/#/r/1.j.e30')).toEqual({ kind: 'routine-link', payload: '1.j.e30' })
    expect(routeScannedText('  https://example.com/sub/#/r/1.d.abc  ')).toEqual({ kind: 'routine-link', payload: '1.d.abc' })
    expect(routeScannedText('forklift://r#1.j.e30')).toEqual({ kind: 'routine-link', payload: '1.j.e30' })
  })

  it('upstream website links (share page, routines library) are just text now', () => {
    expect(routeScannedText('https://opengym.ch/r#1.j.e30')).toMatchObject({ kind: 'unknown' })
    expect(routeScannedText('opengym.ch/r#1.d.abc')).toMatchObject({ kind: 'unknown' })
    expect(routeScannedText('https://opengym.ch/routines/bar-and-floor/#copy')).toMatchObject({ kind: 'unknown' })
  })

  it('an old NFC sticker link is unknown: the stickers are gone', () => {
    expect(routeScannedText('https://opengym.ch/nfc?do=checkin&card=c1')).toEqual({ kind: 'unknown', text: 'https://opengym.ch/nfc?do=checkin&card=c1' })
    expect(routeScannedText('forklift://start')).toEqual({ kind: 'unknown', text: 'forklift://start' })
  })

  it('shows anything else back as it was read', () => {
    expect(routeScannedText('4006381333931')).toEqual({ kind: 'unknown', text: '4006381333931' })
    expect(routeScannedText('https://example.com/routines/a/')).toEqual({ kind: 'unknown', text: 'https://example.com/routines/a/' })
    expect(routeScannedText('https://example.com/#/r/not-a-payload')).toMatchObject({ kind: 'unknown' })
    expect(routeScannedText('')).toEqual({ kind: 'unknown', text: '' })
    expect(routeScannedText(undefined)).toEqual({ kind: 'unknown', text: '' })
  })

  it('keeps what it shows short', () => {
    expect(shownText('a\n b')).toBe('a b')
    const long = shownText('x'.repeat(200))
    expect(long.length).toBe(80)
    expect(long.endsWith('…')).toBe(true)
  })
})
