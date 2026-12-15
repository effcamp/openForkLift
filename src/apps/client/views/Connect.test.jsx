// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { answered } from '../test/utils/trpc.ts'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

const calls = []
vi.mock('../lib/api.ts', () => ({
  api: vi.fn(async (path, init) => {
    calls.push({ path, body: init?.body ? JSON.parse(init.body) : null })
    if (path.startsWith('/api/oauth/request')) {
      if (path.includes('gone')) throw Object.assign(new Error('expired'), { status: 404 })
      return { id: 'r1', client: 'Claude', redirectHost: 'claude.ai', scopes: { workouts: 'view', plans: 'view', bodyweight: 'off', measurements: 'off', notes: 'off' }, limits: { workouts: 'view', plans: 'apply', bodyweight: 'off', measurements: 'off', notes: 'off' } }
    }
    return { redirect: 'https://claude.ai/api/mcp/auth_callback?code=c&state=s' }
  }),
  appBase: () => '/', remoteAuth: () => null
}))
const { default: Connect } = await import('./Connect.tsx')
const { queryClient } = await import('../lib/query.ts')

let host, root
beforeEach(() => { calls.length = 0; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host) })
afterEach(() => { act(() => root.unmount()); host.remove(); queryClient.clear() })
const mount = async id => { await act(async () => { root.render(<QueryClientProvider client={queryClient}><MemoryRouter initialEntries={['/connect/' + id]}><Routes><Route path="/connect/:id" element={<Connect />} /></Routes></MemoryRouter></QueryClientProvider>) }); await act(answered) }
const btn = text => [...host.querySelectorAll('.btn')].find(b => b.textContent.trim() === text)

describe('the connector consent screen', () => {
  it('names the assistant and where it goes back, and approves with the scopes it shows', async () => {
    const assign = vi.fn()
    Object.defineProperty(window, 'location', { value: { ...window.location, assign }, writable: true })
    await mount('r1')
    expect(host.textContent).toContain('Claude wants to use your ForkLift')
    expect(host.textContent).toContain('claude.ai')
    await act(async () => { btn('Allow').click() }); await act(answered)
    const approve = calls.find(c => c.path === '/api/oauth/approve')
    expect(approve.body).toEqual({ id: 'r1', scopes: { workouts: 'view', plans: 'view', bodyweight: 'off', measurements: 'off', notes: 'off' } })
    expect(assign).toHaveBeenCalledWith('https://claude.ai/api/mcp/auth_callback?code=c&state=s')
  })
  it('offers only what the assistant asked for: nothing for a category it left out', async () => {
    await mount('r1')
    const text = host.textContent
    expect(text).toContain('Plans')
    expect(text).not.toContain('Body weight')
  })
  it('coming back to the screen asks again: the request may have been answered since', async () => {
    await mount('r1')
    await act(async () => { root.render(null) }); await act(answered)
    await mount('r1')
    expect(calls.filter(c => c.path.startsWith('/api/oauth/request'))).toHaveLength(2)
  })
  it('an expired request says so and makes nothing', async () => {
    await mount('gone')
    expect(host.textContent).toContain('This sign-in has expired')
    expect(calls.some(c => c.path === '/api/oauth/approve')).toBe(false)
  })
})
