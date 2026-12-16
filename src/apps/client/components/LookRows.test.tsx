// @vitest-environment happy-dom
// Settings → Look & Home: the background and the accent are two choices, kept in the profile.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { State } from '@forklift/core/model'
import { accentPair } from '@forklift/theme'
import { applyLook, currentAccent } from '../lib/look.ts'
import LookRows from './LookRows.tsx'

let host: HTMLDivElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

const show = (over: Partial<State>) => {
  const S = { theme: 'dark', ...over } as State
  act(() => root.render(<LookRows S={S} update={fn => fn(S)} />))
  return S
}
/** A segment by its words, a swatch by its name. */
const button = (name: string) =>
  [...host.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent) === name)
const pressed = (name: string) => button(name)?.getAttribute('aria-pressed')

describe('LookRows', () => {
  it('starts on charcoal with yellow, and keeps each choice on its own', () => {
    const S = show({})
    expect(pressed('Charcoal')).toBe('true')
    expect(pressed('Yellow')).toBe('true')
    act(() => button('Grey')?.click())
    expect(S).toMatchObject({ themeBackground: 'grey' })
    expect(S.themeAccent).toBeUndefined()
    act(() => button('Blue')?.click())
    expect(S).toMatchObject({ themeBackground: 'grey', themeAccent: 'blue' })
  })
  it('offers no background on the light theme, which has the one', () => {
    show({ theme: 'light' })
    expect(host.textContent).not.toContain('Background')
    expect(pressed('Yellow')).toBe('true')
  })
})

describe('applyLook', () => {
  it('puts the look on the page root, and the accent where the native views read it', () => {
    const page = document.documentElement.dataset
    applyLook({ theme: 'dark', themeBackground: 'black', themeAccent: 'violet' })
    expect(page).toMatchObject({ theme: 'dark', background: 'black', accent: 'violet' })
    expect(currentAccent()).toEqual(accentPair({ accent: 'violet' }))
    // an older profile, or a newer app's choice
    applyLook({ theme: 'light', themeAccent: 'neon' })
    expect(page).toMatchObject({ theme: 'light', background: 'charcoal', accent: 'yellow' })
  })
})
