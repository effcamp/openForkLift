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
    setRemoteAuth: base => { sim.thisApp().base = base },
    deviceSignIn: base => post('/api/login/device', { base }),
    passwordLogin: async password => (await post('/api/login/password', { password })).user,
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
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true }, registerPlugin: name => (name === 'SaveFile' ? sim.SaveFile : {}) }))
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast() {}, stopRest() {}, abandonWork() {} }) } }))
vi.mock('../sheets.tsx', () => sim.sheets)
// The built-in exercises are the same at every start, and slow to read.
vi.mock('@forklift/exercise-catalogue', async original => (sim.catalogue ??= await original().then(m => {
  const all = m.builtInCatalogue()
  return { ...m, builtInCatalogue: () => all, activeCatalogue: () => all }
})))

import { EDITS, sheets } from './simulator/app.js'
import { FAULTS } from './simulator/faults.js'
import { KNOWN, causeOf, playKnown } from './simulator/known-failures.js'
import { PUT_RIGHT } from './simulator/put-right.js'
import * as game from './simulator/play.js'
import { Filesystem, SaveFile, SecureStorage, installWorld, request, thisApp } from './simulator/world.js'

Object.assign(sim, { request, Filesystem, SaveFile, SecureStorage, sheets, thisApp })

// Many runs in a test, and a busy machine now and then.
vi.setConfig({ testTimeout: 60_000 })

let world
beforeAll(() => { world = installWorld() })
afterAll(() => world.restore())
// Every run starts from the same chance ids, so that it is the same each time.
const play = (run, how) => { world.fresh(); return game.play(run, how) }
const cause = (run, problems) => causeOf(run, problems, play)

const { VITE_SIM_RUNS, VITE_SIM_FROM = '1', VITE_SIM_RUN, VITE_SIM_OUT, VITE_SIM_KNOWN, VITE_SIM_BESIDE, VITE_SIM_BACKUPS } = import.meta.env
const QUICK = 40

const from = Number(VITE_SIM_FROM)
const count = Number(VITE_SIM_RUNS) || QUICK
// For the long run (scripts/sim-sync.mjs), which gathers these from several processes.
const tell = text => { if (VITE_SIM_OUT) appendFileSync(VITE_SIM_OUT, text + '\n') }

describe.runIf(VITE_SIM_RUN)('one run again', () => {
  it('is played to its end', async () => {
    const run = JSON.parse(VITE_SIM_RUN)
    const { problems, log } = await play(run, { trace: true })
    const known = problems.length && (await cause(run, problems))
    tell([...log, 'Then: ' + (problems.map(p => p.text).join('; ') || 'all is well'), known ? 'Known: ' + known.cause : ''].join('\n'))
    expect(problems).toEqual([])
  })
})

describe.skipIf(VITE_SIM_RUN)('two devices and an assistant', () => {
  it(`end up the same, with the last edit of everything, in ${count} random orders`, { timeout: 300_000 + count * 2000 }, async () => {
    let failed = 0
    // Three that fail say enough: when the sync is broken for good, all of them do.
    for (let seed = from; seed < from + count && failed < 3; seed++) {
      const run = (VITE_SIM_BESIDE ? game.writeRunBeside : VITE_SIM_BACKUPS ? game.writeRunWithBackups : game.writeRun)(seed)
      const first = await play(run)
      const wrong = first.problems.length > 0
      const known = wrong ? await cause(run, first.problems) : null
      // The quick size knows which of its runs fail: a known cause in any other is news.
      const fine = !wrong || (known && (VITE_SIM_OUT || known.quick?.includes(seed)))
      const text = !fine || (wrong && VITE_SIM_KNOWN) ? await game.report(run, first, { again: play, causeOf: cause, ms: VITE_SIM_OUT ? 60_000 : 20_000 }) : null
      if (!fine) failed++
      if (!fine && !VITE_SIM_OUT) console.error(text + (known ? `\nIt looks like a known one, which this run did not have before: ${known.cause}` : ''))
      tell(JSON.stringify({ seed, well: !wrong, cause: known && KNOWN.indexOf(known), text, judged: first.judged, kinds: [...new Set(first.problems.map(p => p.kind))] }))
    }
    // The long run tells of them itself.
    expect(VITE_SIM_OUT ? 0 : failed, 'runs that fail, told of above').toBe(0)
  })
})

// The third shares no code with the app (simulator/newer.js), so where the two disagree one of them has the rules wrong.
describe.skipIf(VITE_SIM_OUT || VITE_SIM_RUN)('two devices beside a third, which is written from the rules and has the server switch the unit', () => {
  it('end up the same as beside each other', { timeout: 120_000 }, async () => {
    for (let seed = 1; seed <= 15; seed++) {
      const run = game.writeRunBeside(seed)
      const { problems, log } = await play(run)
      expect(problems.length === 0 || (await cause(run, problems)), log.join('\n') + problems.map(p => p.text).join('; ')).toBeTruthy()
    }
  })
})

describe.skipIf(VITE_SIM_OUT || VITE_SIM_RUN)('two devices that import backups, reset everything, and sign in in every way', () => {
  it('end up the same, with the last edit of everything', { timeout: 120_000 }, async () => {
    for (let seed = 1; seed <= 20; seed++) {
      const run = game.writeRunWithBackups(seed)
      const { problems, log } = await play(run)
      const fine = !problems.length || (await cause(run, problems))?.quick.includes(seed)
      expect(fine, `Run ${seed}: ${problems.map(p => p.text).join('; ')}\n${log.join('\n')}`).toBeTruthy()
    }
  })
})

// What must never go wrong, and comes up in the random orders too seldom to count on.
describe.skipIf(VITE_SIM_OUT)('whatever happens', () => {
  const run = (other, steps) => ({ seed: 0, other, page: 1000, skew: [0, 0], steps: steps.map((s, i) => ({ n: i + 1, wait: 20_000, by: 'other', x: 0, y: 0, kg: 100, ...s })) })
  const edits = Object.keys(EDITS).map(what => ({ do: 'edit', what }))

  it.each(['phone', 'browser'])('a device without a connection keeps every edit when the app is closed before it is sent (%s)', async other => {
    const { problems, log } = await play(run(other, [{ do: 'link', to: 'down' }, ...edits, { by: 'assistant', do: 'edit', what: 'write note', x: 1 }, { do: 'restart' }]))
    expect(problems, log.join('\n')).toEqual([])
    expect(log.length).toBeGreaterThan(edits.length)
  })

  it.each(['phone', 'browser'])('and keeps each edit by itself as well (%s)', async other => {
    for (const edit of edits) {
      const { problems, log } = await play(run(other, [{ do: 'link', to: 'down' }, edit, { do: 'restart' }]))
      expect(problems, log.join('\n')).toEqual([])
    }
  })

  // The file keeps the emptied copy of the sign-out then: taken for this account's, that once deleted everything.
  it('a phone that signs in with a full disk deletes nothing', async () => {
    for (const room of [5000, 100_000]) {
      const { problems, log } = await play(run('phone', [{ do: 'leave' }, { do: 'full', room, disk: 0 }, { do: 'sign in' }]))
      expect(problems, log.join('\n')).toEqual([])
    }
  })

  // Without a full disk as well, whichever write it is stopped at.
  it('nor one that is stopped in the middle of a sign-out, and of the sign-in after it', async () => {
    for (let at = 0; at < 14; at++)
      for (const next of [0, 2, 3, 5]) {
        const { problems, log } = await play(run('phone', [{ do: 'stop', at, wait: 2000 }, { do: 'leave', wait: 2000 }, { do: 'restart' }, { do: 'stop', at: next, wait: 200 }, { do: 'sign in', wait: 2000 }, { do: 'restart' }]))
        expect(problems, log.join('\n')).toEqual([])
      }
  })
})

describe.skipIf(VITE_SIM_OUT)('what went wrong once', () => {
  it.each(Object.entries(PUT_RIGHT))('no longer does: %s', async (_what, run) => {
    const { problems, log } = await play(run)
    expect(problems, log.join('\n')).toEqual([])
  })
})

describe.skipIf(VITE_SIM_OUT)('the simulator itself', () => {
  it('plays a run the same way each time', async () => {
    for (const seed of [4, 5, 11, 14]) {
      const [a, b] = [await play(game.writeRun(seed), { trace: true }), await play(game.writeRun(seed), { trace: true })]
      expect(a.log.length).toBeGreaterThan(5)
      expect(b).toEqual(a)
    }
  })

  it.each(Object.entries(FAULTS))('finds it when %s', async (_name, fault) => {
    let found = null
    for (let seed = 1; seed <= 20 && !found; seed++) found = (await play(fault.run ?? game.writeRun(seed), { fault })).problems.find(p => p.kind === fault.kind)
    expect(found?.kind).toBe(fault.kind)
  })

  for (const known of KNOWN) it(`still finds the known failure: ${known.cause}`, async () => {
    const got = await playKnown(known, play)
    expect(got, 'This run ends well now. If your change put that right, take the entry out of store/simulator/known-failures.js, so that it counts as a new failure from here on (docs/design/SYNC_SIMULATOR.md).').not.toBeNull()
    expect((await causeOf(got.run, got.problems, play))?.cause).toBe(known.cause)
  })
})
