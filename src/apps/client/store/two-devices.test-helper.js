/* Two devices of one account in one test: each a store of its own over a localStorage of its own, both on the
   server of record-server.test-helper.js. Only one runs at a time (`on`): the other's storage is put away. The
   test's mock of lib/api.ts hands every call to `wire.answer`. */
import { vi } from 'vitest'
import { DEF } from './profile/defaults.ts'
import { recordServer } from './record-server.test-helper.js'
import { SAVE, savedRecs } from '../test/utils/saved.ts'

const clone = v => JSON.parse(JSON.stringify(v))
export const flush = async () => { for (let i = 0; i < 60; i++) await Promise.resolve() }

/** `wire`: what the mocked api calls; `clock()`: the time, the server's and both devices'. */
export async function twoDevices(wire, clock, profile) {
  let whole, active
  const server = recordServer({ mockImplementation: f => { whole = f } }, { ...clone(DEF), unit: 'kg', ...profile })
  // What the server held after each call that changed it.
  const history = []
  const reach = async (path, opts) => {
    const before = server.cursor()
    const a = { ...await whole(path, opts), now: clock() }
    if (server.cursor() !== before) history.push(server.doc())
    return a
  }
  wire.answer = (path, opts) => active.answer(path, opts)

  const open = async d => {
    vi.resetModules()
    d.useStore = (await import('./useStore.ts')).useStore
    d.useStore.setState({ user: { id: 'me' }, ready: true })
  }
  const swap = d => {
    if (active === d) return
    if (active) active.saved = Object.entries(localStorage)
    localStorage.clear()
    for (const [k, v] of d.saved) localStorage.setItem(k, v)
    active = d
  }
  const device = name => {
    const d = {
      name, saved: [[SAVE, JSON.stringify({ owner: 'me' })]], link: 'up', useStore: null,
      // 'down': nothing arrives; 'deaf': it arrives, and the answer is lost.
      answer: async (path, opts) => {
        if (d.link === 'down') throw new Error('offline')
        const a = await reach(path, opts)
        if (d.link === 'deaf') throw new Error('offline')
        return a
      },
      /** Runs `run` with this device's storage in place. */
      on: async run => { swap(d); const out = await run(d.useStore.getState()); await flush(); return out },
      get S() { return d.useStore.getState().S },
      recs: () => { swap(d); return savedRecs() },
      update: mut => d.on(s => { s.update(mut) }),
      /** Settings, unit, "Convert the numbers"; sent at once, as far as the connection goes. */
      setUnit: (to, how) => d.on(s => s.setUnit(to, how)),
      push: () => d.on(s => s.pushState()),
      pull: () => d.on(s => s.pullState()),
      restart: () => d.on(async () => {
        d.useStore.setState({ user: null, ready: false }) // the old one is gone: nothing of it runs on
        await open(d)
      }),
    }
    return d
  }
  const [a, b] = [device('a'), device('b')]
  for (const d of [a, b]) {
    swap(d)
    await open(d)
    for (let i = 0; i < 2; i++) await d.pull()
  }
  await a.pull()
  return {
    a, b, server, history, reach,
    close() { for (const d of [a, b]) d.useStore.setState({ user: null, ready: false }); localStorage.clear() },
  }
}
