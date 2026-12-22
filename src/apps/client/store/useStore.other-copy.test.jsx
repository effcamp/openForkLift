// @vitest-environment happy-dom

/* Two tabs over plain http, where the browser has no lock and both run (lib/one-tab.ts). The last to save wins, but what
   one of them knows of the server is never left beside the other's copy: a record that copy lacks would go out as
   deleted at the next start, and be gone on the phone too. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ answer: null }))
vi.mock('../lib/api.ts', async () => {
  const api = (...a) => wire.answer(...a)
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { DEF } from './profile/defaults.ts'
import { recordServer } from './record-server.test-helper.js'

const workout = (id, d) => ({ id, d, start: 1, end: 2, entries: [] })
let server, clock, tabs

async function openTab() {
  vi.resetModules()
  const { useStore } = await import('./useStore.ts')
  useStore.setState({ user: { id: 'me' }, ready: true })
  tabs.push(useStore)
  await pull(useStore)
  return useStore
}
const pull = async tab => { clock += 10_000; await tab.getState().pullState() }
const tick = tab => { clock += 10_000; tab.getState().update(s => { s.active = { id: 'a' + clock, start: 1, entries: [] } }) }

beforeEach(() => {
  clock = Date.UTC(2026, 11, 1, 12)
  tabs = []
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  localStorage.clear()
  localStorage.setItem('gym_owner', 'me')
  let whole
  server = recordServer({ mockImplementation: f => { whole = f } }, { ...JSON.parse(JSON.stringify(DEF)), unit: 'kg', workouts: [workout('w1', '2026-12-01')] })
  wire.answer = async (...a) => ({ ...await whole(...a), now: clock })
})
afterEach(() => {
  vi.restoreAllMocks()
  for (const t of tabs) t.setState({ user: null, ready: false })
  localStorage.clear()
})

it.each([
  ['a set ticked in the tab that has not pulled it', async a => { tick(a) }],
  ['and the other one asks the server again', async (a, b) => { tick(a); await pull(b) }],
  ['and both go on', async (a, b) => { tick(a); await pull(b); tick(b); tick(a); await pull(b) }],
])('a workout from the phone stays: %s', async (_, then) => {
  const a = await openTab()
  const b = await openTab()
  const S = server.doc()
  server.write({ ...S, workouts: [...S.workouts, workout('phone', '2026-12-02')] }, clock)
  await pull(b)
  await then(a, b)
  for (const t of tabs) t.setState({ user: null, ready: false })
  const again = await openTab()
  await pull(again)
  expect(server.sent().filter(c => c.deleted)).toEqual([])
  for (const X of [server.doc(), again.getState().S]) expect(X.workouts.map(w => w.id)).toEqual(['w1', 'phone'])
})
