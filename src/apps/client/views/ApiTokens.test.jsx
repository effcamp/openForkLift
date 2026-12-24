// @vitest-environment happy-dom
// Settings → Integrations → API tokens: the list, making a token (shown once), revoking, and the
// MCP address, against a mocked API.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { answered } from '../test/utils/trpc.ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ config: { api_tokens: true }, sheets: [], toasts: [], calls: [], answers: {}, confirm: null }))
vi.mock('../store/useStore.ts', () => {
  const snap = () => ({ S: {}, user: { id: 'u1' }, config: mocks.config })
  const useStore = selector => (selector ? selector(snap()) : snap())
  useStore.getState = snap
  return { useStore }
})
vi.mock('../store/useUI.ts', () => {
  const snap = () => ({ toast: m => mocks.toasts.push(m), openSheet: render => { mocks.sheets.push(render) } })
  const useUI = selector => (selector ? selector(snap()) : snap())
  useUI.getState = snap
  return { useUI }
})
vi.mock('../lib/api.ts', async () => ({
  // The server's answers, by procedure ('tokens.list'); what was sent is in mocks.calls.
  trpcFetch: (await import('../test/utils/trpc.ts')).fakeTrpcFetch((path, input) => {
    mocks.calls.push([path, input])
    const a = mocks.answers[path]
    return typeof a === 'function' ? a(input) : a ?? {}
  }),
  appBase: () => '/',
  remoteAuth: () => null,
}))
vi.mock('../lib/clipboard.ts', () => ({ copyText: vi.fn(async () => true) }))
vi.mock('../sheets.tsx', () => ({ confirmSheet: o => { mocks.confirm = o } }))

const { default: ApiTokensPage } = await import('./ApiTokens.tsx')
const { queryClient } = await import('../lib/query.ts')
const { tokenLine, mcpAddress } = await import('../lib/api-tokens.ts')

let host, root
const render = async el => { await act(async () => { root.render(<QueryClientProvider client={queryClient}>{el}</QueryClientProvider>) }); await act(answered) }
const openSheet = async () => {
  const el = mocks.sheets.at(-1)(() => { mocks.closed = true })
  const h = document.createElement('div'); document.body.appendChild(h)
  const r = createRoot(h)
  await act(async () => { r.render(<QueryClientProvider client={queryClient}>{el}</QueryClientProvider>) })
  return h
}
const click = async el => { await act(async () => { el.click() }); await act(answered) }
const byText = (h, txt) => [...h.querySelectorAll('button, .lrow, [role=button]')].find(b => b.textContent.includes(txt))

const TOK = { id: 't_1', name: 'Claude', hint: 'abcdef', scopes: { workouts: 'view', plans: 'apply', bodyweight: 'off', measurements: 'off', notes: 'off' }, created: Date.now() - 3600e3, exp: null, used: null }
beforeEach(() => {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  mocks.sheets = []; mocks.calls = []; mocks.toasts = []; mocks.confirm = null
  mocks.answers = {
    'tokens.create': { token: 'ogt_' + 'x'.repeat(43), tokens: [TOK], id: 't_1' },
    'tokens.list': { tokens: [], days: [7, 30, 90, 365, 0], defaultDays: 90, mcp: true }
  }
})
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; queryClient.clear() })

describe('API tokens page', () => {
  it('shows the MCP address and an empty list, and makes a token that is shown once', async () => {
    await render(<ApiTokensPage />)
    expect(host.textContent).toContain('http://localhost:3000/mcp'.replace('http://localhost:3000', location.origin))
    expect(host.textContent).toContain('No tokens yet')
    await click(byText(host, 'New token'))
    const sheet = await openSheet()
    await click(byText(sheet, 'Make token'))
    expect(mocks.calls.at(-1)).toEqual(['tokens.create', { name: 'API token', scopes: { workouts: 'view', plans: 'view', bodyweight: 'off', measurements: 'off', notes: 'off', nutrition: 'off', reports: 'off', health: 'off', cycle: 'off' }, days: 90 }])
    expect(sheet.querySelector('.intg-secret').textContent).toBe('ogt_' + 'x'.repeat(43))
    expect(sheet.textContent).toContain('only time ForkLift shows it')
    expect(host.textContent).toContain('Claude')
  })

  it('a list that did not load is not an empty one, and an older server says so', async () => {
    mocks.answers['tokens.list'] = () => { throw Object.assign(new Error('Your server is older than this app.'), { status: 404 }) }
    await render(<ApiTokensPage />)
    expect(host.textContent).toContain('Your server is older than this app.')
    expect(host.textContent).not.toContain('No tokens yet')
  })

  it('says what a token that may change nutrition covers, and only for that one', async () => {
    for (const [nutrition, says] of [['apply', true], ['view', false]]) {
      mocks.answers['tokens.list'] = { tokens: [{ ...TOK, scopes: { ...TOK.scopes, nutrition } }], mcp: false }
      queryClient.clear()
      await render(<ApiTokensPage />)
      await click(byText(host, 'Claude'))
      expect((await openSheet()).textContent.includes('one it adds can be seen by every account on this server')).toBe(says)
    }
  })

  it('lists a token with what it may do, and revokes it', async () => {
    mocks.answers['tokens.list'] = { tokens: [TOK], mcp: false }
    mocks.answers['tokens.revoke'] = { tokens: [], revoked: 1 }
    await render(<ApiTokensPage />)
    expect(host.textContent).not.toContain('MCP address')
    expect(host.textContent).toContain('Sees: Workouts, Plans & routines. May change: Plans & routines')
    expect(host.textContent).toContain('Never used')
    await click(byText(host, 'Claude'))
    const sheet = await openSheet()
    expect(sheet.textContent).toContain('ogt_abcdef')
    await click(byText(sheet, 'Revoke'))
    expect(mocks.calls.at(-1)).toEqual(['tokens.revoke', { id: 't_1' }])
    expect(mocks.toasts).toContain('Token revoked')
    expect(host.textContent).toContain('No tokens yet')
  })
})

describe('helpers', () => {
  it('tokenLine and mcpAddress', () => {
    expect(tokenLine({ workouts: 'off' })).toBe('Sees nothing right now')
    expect(mcpAddress({ base: 'https://gym.example.com/' })).toBe('https://gym.example.com/mcp')
    expect(mcpAddress(null, { origin: 'https://g.example', pathname: '/' })).toBe('https://g.example/mcp')
  })
})
