
/* The phone build with no server to talk to. Its WebView's own origin is Capacitor's local asset
   server, which answers every path — PUT /api/data included — with index.html and a 200. A phone
   whose pairing was gone sent its pushes there and marked every change as synced. Without a
   paired base, api() now refuses before any request goes out. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./mobile.ts', () => ({ MOBILE: true }))

import { api, beacon, setRemoteAuth } from './api.ts'

beforeEach(() => setRemoteAuth('', null))   // the start has read the pairing, and there is none
afterEach(() => { vi.unstubAllGlobals(); setRemoteAuth('', null) })

describe('api() on the phone build', () => {
  it('without a paired server it refuses with not-paired (status 0) and never calls fetch', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    await expect(api('/api/data', { method: 'PUT', body: '{}' })).rejects.toMatchObject({ code: 'not-paired', status: 0 })
    await expect(api('/api/me')).rejects.toMatchObject({ code: 'not-paired', status: 0 })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('paired, it talks to the server with the pairing token', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ rev: 3 }), { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetch)
    setRemoteAuth('https://gym.example.com', 'TOKEN')
    await expect(api('/api/data/rev')).resolves.toEqual({ rev: 3 })
    expect(fetch.mock.calls[0][0]).toBe('https://gym.example.com/api/data/rev')
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer TOKEN')
  })
})

describe('before the start has read which server the phone is paired with', () => {
  // A new copy of the module: what the start said once stays known.
  const fresh = async () => { vi.resetModules(); return import('./api.ts') }
  const ok = () => vi.fn(async () => new Response('{"ok":true}', { status: 200 }))
  const settled = p => Promise.race([p.then(() => true, () => true), new Promise(r => setTimeout(() => r(false), 20))])

  it('a request waits, then goes to that server with its token', async () => {
    const fetch = ok()
    vi.stubGlobal('fetch', fetch)
    const a = await fresh()
    const asked = a.api('/api/me')
    const file = a.apiBlob('/api/media/x')
    expect(await settled(asked)).toBe(false)
    expect(await settled(file)).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
    a.setRemoteAuth('https://gym.example.com', 'TOKEN')
    await expect(asked).resolves.toEqual({ ok: true })
    await file
    expect(fetch.mock.calls.map(c => c[0])).toEqual(['https://gym.example.com/api/me', 'https://gym.example.com/api/media/x'])
    expect(fetch.mock.calls.every(c => c[1].headers.Authorization === 'Bearer TOKEN')).toBe(true)
  })

  it('a request waits, then is refused when there is no server', async () => {
    const fetch = ok()
    vi.stubGlobal('fetch', fetch)
    const a = await fresh()
    const asked = [a.api('/api/me'), a.apiBlob('/api/media/x'), a.apiUpload('/api/media/x', new Blob(['x']), 'image/png')]
    expect(await settled(Promise.race(asked))).toBe(false)
    a.setRemoteAuth('', null)
    for (const p of asked) await expect(p).rejects.toMatchObject({ code: 'not-paired', status: 0 })
    expect(fetch).not.toHaveBeenCalled()
  })
})

// The workout screen's "left" beacon went to https://localhost/api/activity on every phone, paired
// or not: Capacitor's asset server answered it with index.html (Android QA, v1.3.9).
describe('the "left" beacon on the phone build', () => {
  it('is never sent, paired or not: the api() call beside it is the one that reaches the server', () => {
    const sendBeacon = vi.fn(() => true)
    vi.stubGlobal('navigator', { ...navigator, sendBeacon })
    expect(beacon('activity', { active: false })).toBe(false)
    setRemoteAuth('https://gym.example.com', 'TOKEN')
    expect(beacon('activity', { active: false })).toBe(false)
    expect(sendBeacon).not.toHaveBeenCalled()
  })
})
