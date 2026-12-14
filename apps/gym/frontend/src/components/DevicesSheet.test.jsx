// @vitest-environment happy-dom
// The Devices sheet: the sync server's row, a state word with its own glyph, "Last heard" only when
// it is down, one fix button when it is broken.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const m = vi.hoisted(() => ({ rows: [], go: vi.fn(), retry: vi.fn(), pair: vi.fn(), connect: vi.fn(), signin: vi.fn() }))
vi.mock('./useDeviceLink.js', () => ({ useDeviceLink: () => ({ rows: m.rows, overall: 'ok', checking: false }) }))
vi.mock('../lib/nav.js', () => ({ closeThenNav: (_c, to) => m.go(to) }))
vi.mock('./ServerSync.tsx', () => ({
  syncNowWithToast: () => m.retry(), pairAgain: () => m.pair(), connectServer: () => m.connect(), signInAgain: () => m.signin(),
  actionLabel: v => ({ retry: 'Try again', pair: 'Pair again', signin: 'Sign in', connect: 'Connect' })[v.action] || null,
}))

import { DevicesSheet } from './DevicesSheet.tsx'

const row = (id, kind, state, over = {}) => ({ id, kind, state, speed: null, lastHeard: null, warn: false, fix: null, ...over })
let host, root
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host) })
afterEach(() => { act(() => root.unmount()); host.remove() })
const render = async rows => { m.rows = rows; await act(async () => { root.render(<DevicesSheet close={() => {}} />) }) }

describe('DevicesSheet', () => {
  it('names the state in words and gives a broken server one fix button', async () => {
    await render([row('server', 'server', 'offline', { warn: true, fix: 'server', action: 'retry', pending: true, lastHeard: Date.now() - 5 * 60e3 })])
    expect(host.textContent).toContain('Sync server')
    expect(host.textContent).toContain('Offline')
    expect(host.textContent).toContain('Last heard')
    expect(host.textContent).toContain('Your changes wait on this phone')
    expect(host.querySelectorAll('button.dev-fix').length).toBe(1)
  })
  it('says changes wait only when some are pending', async () => {
    await render([row('server', 'server', 'offline', { warn: true, fix: 'server', action: 'retry' })])
    expect(host.textContent).not.toContain('Your changes wait on this phone')
  })
  it('a synced server says what it syncs, with no fix button', async () => {
    await render([row('server', 'server', 'ok')])
    expect(host.textContent).toContain('All synced')
    expect(host.textContent).toContain('Workouts, plans and history')
    expect(host.querySelector('button.dev-fix')).toBeNull()
  })
  it('says when nothing is connected and offers Settings', async () => {
    await render([])
    expect(host.textContent).toContain('No devices connected')
    host.querySelector('button.dev-fix').click()
    expect(m.go).toHaveBeenCalledWith('/settings')
  })
  it.each([['retry', 'Try again', 'retry'], ['pair', 'Pair again', 'pair'], ['signin', 'Sign in', 'signin'], ['connect', 'Connect', 'connect']])('the server fix for %s says %s and runs it', async (action, label, fn) => {
    m[fn].mockClear()
    await render([row('server', 'server', 'offline', { warn: true, fix: 'server', action })])
    const b = host.querySelector('button.dev-fix')
    expect(b.textContent).toBe(label)
    await act(async () => { b.click() })
    expect(m[fn]).toHaveBeenCalled()
  })
})
