// @vitest-environment happy-dom
// #329: why connecting failed used to be a two-second toast — too short for "the server was reached
// but refused the app's request (CORS)…" to be read, let alone acted on. It stays under the fields.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { _setLangState } from '../lib/i18n-core.ts'
import { ConnectSheet } from './MobileOnboarding.tsx'

let root, host
const type = (el, value) => act(() => {
  Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const connectButton = () => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Connect')

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  _setLangState('en', null, null, null)
  useUI.setState({ sheets: [], toastMsg: '' })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

describe('ConnectSheet', () => {
  it('shows why connecting failed under the fields, and clears it on the next try', async () => {
    const long = 'Your server was reached, but it refused the app’s request (CORS).'
    const connectToServer = vi.fn().mockRejectedValueOnce(Object.assign(new Error(long), { code: 'cors' })).mockResolvedValueOnce(undefined)
    useStore.setState({ connectToServer })
    const close = vi.fn()
    act(() => root.render(<ConnectSheet close={close} />))
    const [url, pw] = host.querySelectorAll('input')
    type(url, 'gym.example.com')
    type(pw, 'correct horse battery')
    await act(async () => { connectButton().click() })
    const alert = host.querySelector('[role="alert"]')
    expect(alert?.textContent).toBe(long)
    expect(close).not.toHaveBeenCalled()

    await act(async () => { connectButton().click() })
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(close).toHaveBeenCalled()
    expect(connectToServer).toHaveBeenLastCalledWith('gym.example.com', 'correct horse battery', expect.any(Function), { name: '' })
  })

  it('a wrong password is said in words, under the fields', async () => {
    const connectToServer = vi.fn().mockRejectedValueOnce(Object.assign(new Error('wrong password'), { status: 401, data: { code: 'bad-credentials' } }))
    useStore.setState({ connectToServer })
    act(() => root.render(<ConnectSheet close={vi.fn()} />))
    const [url, pw] = host.querySelectorAll('input')
    type(url, 'gym.example.com')
    type(pw, 'nope nope nope')
    await act(async () => { connectButton().click() })
    expect(host.querySelector('[role="alert"]').textContent).toBe('Wrong password.')
  })

  it('a new server: the profile is made from here with a name and the password typed twice', async () => {
    const connectToServer = vi.fn().mockResolvedValueOnce(undefined)
    useStore.setState({ connectToServer })
    const close = vi.fn()
    act(() => root.render(<ConnectSheet close={close} />))
    act(() => [...host.querySelectorAll('button')].find(b => b.textContent === 'New server? Create your profile').click())
    const [url, name, pw, again] = host.querySelectorAll('input')
    type(url, 'gym.example.com')
    type(name, 'andi')
    type(pw, 'correct horse battery')
    type(again, 'correct horse batter')
    const create = () => [...host.querySelectorAll('button')].find(b => b.textContent === 'Create profile')
    await act(async () => { create().click() })
    expect(host.querySelector('[role="alert"]').textContent).toBe('The two passwords are not the same.')
    expect(connectToServer).not.toHaveBeenCalled()
    type(again, 'correct horse battery')
    await act(async () => { create().click() })
    expect(connectToServer).toHaveBeenCalledWith('gym.example.com', 'correct horse battery', expect.any(Function), { name: 'andi' })
    expect(close).toHaveBeenCalled()
  })
})
