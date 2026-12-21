// @vitest-environment happy-dom
// Settings → Integrations (v1.4.4): the cards by platform and server, and the way in from the
// Settings search. Webhooks, Strava and the calendar feed were removed (security cleanup).
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  user: null, config: null, MOBILE: false, health: null, upload: null, sheets: [], navs: [], toast: null, calls: [], answers: {}, confirm: null, menu: null,
}))
vi.mock('../store/useStore.ts', () => {
  const snap = () => ({ S: {}, user: mocks.user, config: mocks.config, coachLocal: null })
  const useStore = selector => (selector ? selector(snap()) : snap())
  useStore.getState = snap
  return { useStore }
})
vi.mock('../store/useUI.ts', () => {
  const snap = () => ({ toast: mocks.toast, openSheet: render => { mocks.sheets.push(render); return { close: vi.fn() } } })
  const useUI = selector => (selector ? selector(snap()) : snap())
  useUI.getState = snap
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => (...a) => mocks.navs.push(a), useLocation: () => ({ pathname: '/settings/integrations', search: mocks.search || '' }) }))
vi.mock('../lib/api.ts', () => ({
  api: vi.fn(async (path, opts) => {
    const body = opts?.body ? JSON.parse(opts.body) : null
    mocks.calls.push([path.split('?')[0], body])
    const a = mocks.answers[path.split('?')[0]]
    if (a instanceof Error) throw a
    return typeof a === 'function' ? a(body) : a ?? {}
  }),
  appBase: () => '/',
}))
vi.mock('../lib/mobile.ts', () => ({ get MOBILE() { return mocks.MOBILE } }))
vi.mock('../lib/demo.ts', () => ({ DEMO: false }))
vi.mock('../lib/health-upload.ts', () => ({
  loadUpload: () => Promise.resolve({ on: !!mocks.upload, user: mocks.upload }),
  onUploadChange: () => () => {},
  uploadOn: (f, user) => !!f?.on && f.user === user?.id,
  disableUpload: async () => { mocks.calls.push(['disableUpload']) },
}))
vi.mock('../lib/health-sync.ts', () => ({
  healthStatus: () => Promise.resolve(mocks.health ? { status: mocks.health.status, platform: mocks.health.platform } : { status: 'unsupported' }),
  loadHealth: () => Promise.resolve(mocks.health || {}),
  onHealthChange: () => () => {},
  disableHealth: vi.fn(async () => ({})),
  disableRead: vi.fn(async () => ({})),
}))
vi.mock('../lib/clipboard.ts', () => ({ copyText: vi.fn(async () => true) }))
vi.mock('../sheets.tsx', () => ({
 
  confirmSheet: o => { mocks.confirm = o },
  menuSheet: o => { mocks.menu = o },
}))
vi.mock('../components/CsvExportSheet.tsx', () => ({ csvExportSheet: vi.fn() }))

import IntegrationsPage from './Integrations.tsx'

let host, root, sheetHost, sheetRoot
beforeEach(() => {
  Object.assign(mocks, { search: '', user: null, config: null, MOBILE: false, health: null, upload: null, sheets: [], navs: [], calls: [], answers: {}, confirm: null, menu: null, toast: vi.fn() })
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  sheetHost = document.createElement('div'); document.body.appendChild(sheetHost); sheetRoot = createRoot(sheetHost)
})
afterEach(() => {
  act(() => { root.unmount(); sheetRoot.unmount() })
  host.remove(); sheetHost.remove()
})

const mount = async (props = {}) => {
  await act(async () => { root.render(<IntegrationsPage {...props} />) })
  await act(async () => { await Promise.resolve(); await Promise.resolve() })
}
const card = id => host.querySelector(`[data-card="${id}"]`)
const pill = id => card(id)?.querySelector('.intg-pill')?.textContent
const action = id => card(id)?.querySelector('.intg-act')
const closeSheet = vi.fn()
const showSheet = async () => {
  await act(async () => { sheetRoot.render(<>{mocks.sheets.at(-1)(closeSheet)}</>) })
  await act(async () => { await Promise.resolve() })
}
const sheetBtn = text => [...sheetHost.querySelectorAll('button')].find(b => b.textContent.trim() === text)

describe('the cards', () => {
  it('a guest in a browser: Health Connect lives in the phone app, MCP needs a server, nothing fake to connect', async () => {
    await mount()
    expect([...host.querySelectorAll('.sect-t')].map(e => e.textContent)).toEqual(['Health & devices', 'Works with', 'Training apps', 'AI & API'])
    expect(pill('health-connect')).toBe('Not available on this device')
    expect(action('health-connect')).toBeNull()
    expect(pill('mcp')).toBe('Needs your server')
    expect(action('mcp')).toBeNull()
    for (const id of ['webhook', 'strava', 'calendar']) expect(card(id)).toBeNull()
    expect(card('coach')).toBeNull()
    // Works with: names only, each a way to the explanation, none a Connect button.
    const chips = [...host.querySelectorAll('.intg-chip')].map(b => b.textContent)
    expect(chips).toEqual(['Garmin', 'COROS', 'Polar', 'Fitbit', 'Samsung Health', 'Oura', 'Withings', 'Renpho'])
    act(() => host.querySelector('.intg-chip').click())
    await showSheet()
    expect(sheetHost.textContent).toContain('Garmin saves to Health Connect on your phone.')
    expect(sheetHost.textContent).toContain('Install the ForkLift app on your phone to use this.')
    // Screen readers hear the name and the state in one go.
    expect(card('mcp').querySelector('.intg-open').getAttribute('aria-label')).toBe('MCP server, Needs your server')
  })

  it('in the phone app: Health Connect, off until set up on its page; imports open their sheets', async () => {
    mocks.MOBILE = true
    mocks.health = { status: 'available', on: false }
    await mount()
    expect(pill('health-connect')).toBe('Off')
    act(() => action('health-connect').click())
    expect(mocks.navs).toEqual([['/settings/health-connect']])
    expect(card('hevy')).toBeNull()
    // The detail sheet says what it does.
    act(() => card('health-connect').querySelector('.intg-open').click())
    await showSheet()
    expect(sheetHost.textContent).toContain('Finished workouts and weigh-ins go to Health Connect.')
    expect(sheetHost.textContent).toContain('Last sync')
  })

  it('connected, Health Connect offers Disconnect, which asks what happens to what it wrote', async () => {
    mocks.MOBILE = true
    mocks.health = { status: 'available', on: true, at: Date.now() - 60000 }
    await mount()
    expect(pill('health-connect')).toBe('Connected')
    act(() => card('health-connect').querySelector('.intg-open').click())
    await showSheet()
    act(() => sheetBtn('Disconnect').click())
    expect(mocks.menu.title).toBe('Disconnect Health Connect?')
    expect(mocks.menu.items.map(i => i.label)).toEqual(['Stop, keep what it wrote', 'Stop and remove what it wrote'])
  })

  it('only sending to the server is connected too, for the account it was turned on for; Disconnect stops it', async () => {
    mocks.MOBILE = true
    mocks.health = { status: 'available', on: false }
    mocks.upload = 'u1'
    mocks.user = { id: 'u2' }
    await mount()
    expect(pill('health-connect')).toBe('Off')
    act(() => root.unmount()); root = createRoot(host)
    mocks.user = { id: 'u1' }
    await mount()
    expect(pill('health-connect')).toBe('Connected')
    act(() => card('health-connect').querySelector('.intg-open').click())
    await showSheet()
    act(() => sheetBtn('Disconnect').click())
    await act(async () => { await mocks.menu.items[0].onClick() })
    expect(mocks.calls).toContainEqual(['disableUpload'])
  })

  it('signed in, even as the owner: no webhook, Strava or calendar card, and nothing asks the server about them', async () => {
    mocks.user = { id: 'u1', admin: true }
    mocks.config = { api_tokens: true }
    await mount()
    for (const id of ['webhook', 'strava', 'calendar']) expect(card(id)).toBeNull()
    expect(mocks.calls.map(c => c[0]).filter(p => p.startsWith('/api/integrations') || p.startsWith('/api/calendar'))).toEqual([])
  })
})

