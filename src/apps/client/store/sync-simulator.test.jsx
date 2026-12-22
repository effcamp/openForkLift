// @vitest-environment happy-dom
/* Random orders of edits on two devices and by an assistant, with everything that can go wrong on the way
   (docs/design/SYNC_SIMULATOR.md). The quick size runs with the other tests. `pnpm sim:sync` plays thousands, and
   one run again. */
import { appendFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

// The one world.js of this file: each start of the app loads its modules anew, a mock's imports among them.
const sim = vi.hoisted(() => ({}))
vi.mock('../lib/api.ts', async original => {
  const { request } = sim
  const { trpcOverRest } = await import('../test/utils/trpc.ts')
  const post = (path, body) => request(path, { method: 'POST', body: JSON.stringify(body) })
  return {
    ...(await original()),
    api: request,
    trpcFetch: trpcOverRest(request),
    setRemoteAuth: () => {},
    deviceSignIn: () => post('/api/login/device', {}),
    passwordLogin: async () => (await post('/api/login/password', {})).user,
  }
})
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA', Documents: 'DOCUMENTS', Cache: 'CACHE' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: sim.Filesystem,
}))
vi.mock('@aparajita/capacitor-secure-storage', () => ({ SecureStorage: sim.SecureStorage }))
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: { cancel: async () => {}, checkPermissions: async () => ({ display: 'denied' }), schedule: async () => {} },
}))
vi.mock('@capacitor/app', () => ({ App: { addListener: async () => ({ remove() {} }) } }))
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true }, registerPlugin: () => ({}) }))
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast() {}, stopRest() {}, abandonWork() {} }) } }))
vi.mock('../sheets.tsx', () => ({ askAddDeviceData: async () => true }))
// The built-in exercises are the same at every start, and slow to read.
vi.mock('@forklift/exercise-catalogue', async original => (sim.catalogue ??= await original().then(m => {
  const all = m.builtInCatalogue()
  return { ...m, builtInCatalogue: () => all, activeCatalogue: () => all }
})))

import { FAULTS } from './simulator/faults.js'
import { KNOWN, causeOf, playKnown } from './simulator/known-failures.js'
import * as game from './simulator/play.js'
import { Filesystem, SecureStorage, installWorld, request } from './simulator/world.js'

Object.assign(sim, { request, Filesystem, SecureStorage })

let world
beforeAll(() => { world = installWorld() })
afterAll(() => world.restore())
// Every run starts from the same chance ids, so that it is the same each time.
const play = (run, how) => { world.fresh(); return game.play(run, how) }

const { VITE_SIM_RUNS, VITE_SIM_FROM = '1', VITE_SIM_RUN, VITE_SIM_OUT, VITE_SIM_KNOWN } = import.meta.env
const QUICK = 40

const from = Number(VITE_SIM_FROM)
const count = Number(VITE_SIM_RUNS) || QUICK
// For the long run (scripts/sim-sync.mjs), which gathers these from several processes.
const tell = text => { if (VITE_SIM_OUT) appendFileSync(VITE_SIM_OUT, text + '\n') }

describe.runIf(VITE_SIM_RUN)('one run again', () => {
  it('is played to its end', async () => {
    const run = JSON.parse(VITE_SIM_RUN)
    const { problems, log } = await play(run, { trace: true })
    const cause = problems.length && (await causeOf(run, problems, play))
    tell([...log, 'Then: ' + (problems.map(p => p.text).join('; ') || 'all is well'), cause ? 'Known: ' + cause.cause : ''].join('\n'))
    expect(log.length).toBeGreaterThan(0)
  })
})

describe.skipIf(VITE_SIM_RUN)('two devices and an assistant', () => {
  it(`end up the same, with the last edit of everything, in ${count} random orders`, { timeout: 60_000 + count * 2000 }, async () => {
    const failed = []
    for (let seed = from; seed < from + count; seed++) {
      const run = game.writeRun(seed)
      const first = await play(run)
      const known = first.problems.length ? await causeOf(run, first.problems, play) : null
      const text = first.problems.length && (!known || VITE_SIM_KNOWN) ? await game.report(run, first, play) : null
      if (text && !known) failed.push(text)
      tell(JSON.stringify({ seed, well: !first.problems.length, cause: known && KNOWN.indexOf(known), text }))
    }
    // The long run tells of them itself.
    expect(VITE_SIM_OUT ? '' : failed.join('\n\n')).toBe('')
  })
})

describe.skipIf(VITE_SIM_OUT)('the simulator itself', () => {
  it('plays a run the same way each time', async () => {
    const [a, b] = [await play(game.writeRun(4)), await play(game.writeRun(4))]
    expect(a.log.length).toBeGreaterThan(5)
    expect(b).toEqual(a)
  })

  it.each(Object.entries(FAULTS))('finds it when %s', { timeout: 60_000 }, async (_name, fault) => {
    let found = null
    for (let seed = 1; seed <= 20 && !found; seed++) found = (await play(fault.run ?? game.writeRun(seed), { fault })).problems.find(p => p.kind === fault.kind)
    expect(found?.kind).toBe(fault.kind)
  })

  it.each(KNOWN.map(k => [k.cause, k]))('still finds the known failure: %s', { timeout: 60_000 }, async (_cause, known) => {
    const got = await playKnown(known, play)
    expect(got, 'This run ends well now. If your change put that right, take the entry out of store/simulator/known-failures.js, so that it counts as a new failure from here on (docs/design/SYNC_SIMULATOR.md).').not.toBeNull()
    expect((await causeOf(got.run, got.problems, play))?.cause).toBe(known.cause)
  })
})
