// @vitest-environment happy-dom
// Settings → Look & Home → Motion, and the text size that follows the phone (lib/display-prefs.ts).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readDisplay, applyDisplay, _resetDisplay, systemTextScale, TEXT_SIZES } from './display-prefs.ts'

afterEach(() => { applyDisplay({ motion: 'system', text: 'default' }, { save: true }); localStorage.clear() })

describe('display prefs', () => {
  it('starts like the phone at the default size', () => {
    localStorage.clear()
    expect(readDisplay()).toEqual({ motion: 'system', text: 'default' })
  })

  it('less motion makes the whole app hear "reduce motion"', () => {
    _resetDisplay()
    const real = { matches: false, addEventListener () {} }
    const win = { matchMedia: () => real, document }
    applyDisplay({ motion: 'less', text: 'default' }, { save: true, win })
    expect(win.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(true)
    expect(typeof win.matchMedia('(prefers-reduced-motion: reduce)').addEventListener).toBe('function')
    expect(win.matchMedia('(min-width: 600px)').matches).toBe(false)
    expect(document.documentElement.classList.contains('reduce-motion')).toBe(true)
    expect(readDisplay()).toEqual({ motion: 'less', text: 'default' })
    applyDisplay({ motion: 'system', text: 'default' }, { win })
    expect(win.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(false)
    expect(document.documentElement.classList.contains('reduce-motion')).toBe(false)
    expect(document.documentElement.style.fontSize).toBe('')
    expect(document.documentElement.classList.contains('text-big')).toBe(false)
  })

  it('ignores what it does not know', () => {
    localStorage.setItem('gym_display', JSON.stringify({ motion: 'wild', text: 'huge' }))
    expect(readDisplay()).toEqual({ motion: 'system', text: 'default' })
  })

  it('has six sizes, Smallest to Largest, in order', () => {
    const k = Object.values(TEXT_SIZES)
    expect(Object.keys(TEXT_SIZES)).toEqual(['smallest', 'small', 'default', 'large', 'larger', 'largest'])
    expect([...k].sort((a, b) => a - b)).toEqual(k)
    expect(TEXT_SIZES.smallest).toBeCloseTo(0.82)
    expect(TEXT_SIZES.largest).toBeCloseTo(1.4)
  })

  it('a size picked in an older version is no longer honoured', () => {
    localStorage.setItem('gym_display', JSON.stringify({ motion: 'less', text: 'largest' }))
    expect(readDisplay()).toEqual({ motion: 'less', text: 'default' })
  })

  it('Default follows the phone, asked through the Android bridge', () => {
    expect(systemTextScale({})).toBe(1)
    expect(systemTextScale({ OpenGymText: { scale: () => 1.15 } })).toBe(1.15)
    expect(systemTextScale({ OpenGymText: { scale: () => 0.88 } })).toBe(0.88)
    // Clamped to the span the layouts are checked at.
    expect(systemTextScale({ OpenGymText: { scale: () => 2 } })).toBe(1.4)
    expect(systemTextScale({ OpenGymText: { scale: () => 0.5 } })).toBe(0.82)
    // Rubbish from a bridge is the default size, never NaN.
    expect(systemTextScale({ OpenGymText: { scale: () => 'x' } })).toBe(1)
    expect(systemTextScale({ OpenGymText: { scale: () => { throw new Error('gone') } } })).toBe(1)
  })

  it('applies the phone size to the root and follows a change', () => {
    _resetDisplay()
    let k = 1.2
    const listeners = {}
    const spy = vi.spyOn(document, 'addEventListener').mockImplementation((n, f) => { listeners[n] = f })
    const win = { document, OpenGymText: { scale: () => k } }
    applyDisplay({ motion: 'system', text: 'default' }, { save: true, win })
    expect(document.documentElement.style.fontSize).toBe('120%')
    expect(document.documentElement.style.getPropertyValue('--text-k')).toBe('1.2')
    k = 0.9
    listeners.visibilitychange()   // back in the app
    expect(document.documentElement.style.fontSize).toBe('90%')
    // Larger and up: a row's value wraps instead of being cut ("Lineare P…", #1105 polish).
    expect(document.documentElement.classList.contains('text-big')).toBe(false)
    k = 1.3
    listeners.visibilitychange()   // back in the app
    expect(document.documentElement.classList.contains('text-big')).toBe(true)
    // A stale pick passed in is ignored: the phone's size stays.
    applyDisplay({ motion: 'system', text: 'smallest' }, { save: true, win })
    expect(document.documentElement.style.fontSize).toBe('130%')
    spy.mockRestore()
    _resetDisplay()
  })
})
