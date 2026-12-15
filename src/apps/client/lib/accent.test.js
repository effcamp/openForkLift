import { describe, expect, it } from 'vitest'
import { cleanHex, sanitizeAccent } from '@forklift/core/accent'

describe('cleanHex', () => {
  it('takes #rrggbb only, in lowercase', () => {
    expect(cleanHex('#A1b2C3')).toBe('#a1b2c3')
    expect(cleanHex(' #00ff00 ')).toBe('#00ff00')
    for (const bad of ['#abc', 'abcdef', '#abcdeg', '#abcdef00', 'red', 'rgb(1,2,3)', '', null, undefined, 123, {}, ['#abcdef'],
      '#000000;background:url(x)', '#000000}body{display:none', 'var(--x)'])
      expect(cleanHex(bad), String(bad)).toBe(null)
  })
})

describe('sanitizeAccent', () => {
  it('drops a malformed own colour and keeps a good one', () => {
    expect(sanitizeAccent({ accent: 'custom', accentCustom: '#FF00AA' })).toEqual({ accent: 'custom', accentCustom: '#ff00aa' })
    expect(sanitizeAccent({ accent: 'custom', accentCustom: 'red;}' })).toEqual({ accent: 'custom' })
  })
  it('keeps an unknown preset word (a newer app’s) but not junk', () => {
    expect(sanitizeAccent({ accent: 'mint' }).accent).toBe('mint')
    expect(sanitizeAccent({ accent: '"><script>' }).accent).toBe('lime')
    expect(sanitizeAccent({ accent: 42 }).accent).toBe('lime')
    expect(sanitizeAccent({ theme: 'dark' })).toEqual({ theme: 'dark' })
  })
})
