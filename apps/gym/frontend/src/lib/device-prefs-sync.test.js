// @vitest-environment happy-dom
// Display prefs in the profile (1.4.6): a profile without them takes this device's, one that
// arrives from another device is applied here, and nothing is written when nothing differs.
import { beforeEach, describe, expect, it } from 'vitest'
import { syncPrefs, savePrefs, prefsOf } from './device-prefs-sync.js'
import { readDisplay, applyDisplay, _resetDisplay } from './display-prefs.js'

const store = S => ({ S, update: fn => { fn(S) } })

beforeEach(() => {
  localStorage.clear()
  _resetDisplay()
  document.documentElement.className = ''
  document.documentElement.removeAttribute('style')
})

describe('device prefs in the profile', () => {
  it('a profile without prefs and a device on the defaults: nothing is written', () => {
    const { S, update } = store({})
    expect(syncPrefs(S, update)).toBe('same')
    expect(S.prefs).toBeUndefined()
  })

  it("a profile without prefs takes this device's", () => {
    applyDisplay({ motion: 'less', text: 'default' }, { save: true })
    const { S, update } = store({})
    expect(syncPrefs(S, update)).toBe('pushed')
    expect(prefsOf(S)).toEqual({ display: { motion: 'less', text: 'default' } })
  })

  it('prefs from another device are applied and cached here', () => {
    const { S, update } = store({ prefs: { display: { motion: 'less', text: 'larger' }} })
    expect(syncPrefs(S, update)).toBe('applied')
    // A text size picked in an older version is not applied: the phone's size stays.
    expect(readDisplay()).toEqual({ motion: 'less', text: 'default' })
    expect(document.documentElement.classList.contains('reduce-motion')).toBe(true)
    expect(document.documentElement.style.fontSize).toBe('')
    expect(syncPrefs(S, update)).toBe('same')
  })

  it('a change here goes into the profile; junk in the profile is cleaned', () => {
    const { S, update } = store({})
    applyDisplay({ motion: 'less', text: 'default' }, { save: true })
    savePrefs(update)
    expect(S.prefs).toEqual({ display: { motion: 'less', text: 'default' } })
    S.prefs = { display: { motion: 'wild', text: 'huge' }, voice: 7 }
    syncPrefs(S, update)
    expect(readDisplay()).toEqual({ motion: 'system', text: 'default' })
  })
})
