// @vitest-environment happy-dom
/* What the store does with a saved copy it cannot read, or only in part (#186): the app starts, the
   original is kept (lib/set-aside.ts), and nothing is deleted on the server for being unreadable
   here. The store reads the saved copy when it is imported, so each test imports it afresh. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ toasts: [] }))
vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test-utils/trpc.ts')).trpcOverRest(api) }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: m => h.toasts.push(m) }) } }))

const clone = v => JSON.parse(JSON.stringify(v))
const workout = (id, d, more = {}) => ({ id, d, start: 1, entries: [{ id: '0025', sets: [{ w: 60, r: 8, done: true }] }], ...more })
const PROFILE = () => ({
  unit: 'kg', restSec: 120, _ts: 5,
  workouts: [workout('w1', '2026-12-01'), workout('w2', '2026-12-02'), workout('w3', '2026-12-03')],
  routines: [{ id: 'r1', name: 'Push', ex: [{ id: '0025', sets: 3 }] }],
  bodyweight: [{ d: '2026-12-01', w: 80 }], exNotes: { '0025': 'seat 4' }, week: { 1: ['r1'] },
})
const ME = 'user-1'

let api, server, useStore
/** The server in step with `synced`, this device's storage holding `saved`, and the app started on it. */
async function start(saved, { synced = null, known = synced } = {}) {
  vi.resetModules()
  api = (await import('../lib/api.ts')).api
  const { recordServer } = await import('./record-server.test-helper.js')
  if (synced) {
    const { DEF } = await import('./useStore.ts')
    server = recordServer(api, { ...clone(DEF), ...known })
    localStorage.clear()
    localStorage.setItem('gym_user', JSON.stringify({ id: ME, name: 'F' }))
    localStorage.setItem('gym_owner', ME)
    server.markInStep(ME)
    if (known !== synced) server.write({ ...clone(DEF), ...synced })
    vi.resetModules()
    const answer = api.getMockImplementation()
    api = (await import('../lib/api.ts')).api
    api.mockImplementation(answer)
  }
  if (saved !== undefined) localStorage.setItem('gym_state_v1', typeof saved === 'string' ? saved : JSON.stringify(saved))
  ;({ useStore } = await import('./useStore.ts'))
  if (synced) {
    useStore.setState({ ready: true, config: { records: true } })
    await useStore.getState().pullState()
  }
  return useStore.getState().S
}
const aside = () => useStore.getState().setAsideList()
const ids = S => S.workouts.map(w => w.id)

beforeEach(() => { localStorage.clear(); h.toasts = []; server = null })
afterEach(() => localStorage.clear())

describe('a saved copy with broken pieces', () => {
  it('opens with the rest, keeps the originals and says nothing twice', async () => {
    const bad = { id: 'w9', entries: 'x' }
    const S = await start({ ...PROFILE(), workouts: [...PROFILE().workouts, null, bad], restSec: {} })
    expect(ids(S)).toEqual(['w1', 'w2', 'w3'])
    expect(S.restSec).toBe(90)
    expect(aside().pieces.map(p => [p.key, p.data])).toEqual(expect.arrayContaining([['workout:#3', null], ['workout:w9', bad], ['setting:restSec', {}]]))
    // The copy on disk is the mended one, so the next start finds nothing new.
    await start()
    expect(aside().pieces.length).toBe(3)
    useStore.getState().dropAside()
    expect(aside()).toEqual({ pieces: [], copies: [] })
  })

  it('deletes and overwrites nothing on the server, and takes its good record back', async () => {
    const p = PROFILE()
    const saved = { ...PROFILE(), workouts: [p.workouts[0], { id: 'w2' }, workout('w3', '2026-12-03', { entries: [null] })], exNotes: [], week: 'x' }
    const { DEF } = await import('./useStore.ts')
    await start({ ...clone(DEF), ...saved }, { synced: p })
    expect(server.sent()).toEqual([])
    const S = useStore.getState().S
    expect(S.workouts).toEqual(p.workouts)
    expect(S.exNotes).toEqual(p.exNotes)
    expect(S.week).toEqual(p.week)
  })

  it('still sends an edit of a record that was only mended', async () => {
    const p = PROFILE()
    const { DEF } = await import('./useStore.ts')
    const edited = workout('w2', '2026-12-02', { name: 'Heavy', bw: '80' })
    await start({ ...clone(DEF), ...PROFILE(), workouts: [p.workouts[0], edited, p.workouts[2]] }, { synced: p })
    expect(server.sent().map(c => [c.id, c.deleted ?? false])).toEqual([['w2', false]])
    expect(server.doc().workouts[1]).toMatchObject({ name: 'Heavy', bw: 80 })
  })
})

describe('a saved copy that is not JSON', () => {
  it('is kept as text, and nothing it was known to hold is deleted on the server', async () => {
    const text = JSON.stringify(PROFILE()).slice(0, -20)
    await start(text, { synced: PROFILE() })
    expect(aside().copies).toEqual([text])
    expect(ids(useStore.getState().S)).toEqual(['w1', 'w2', 'w3'])
    expect(server.sent().filter(c => c.deleted)).toEqual([])
    expect(ids(server.doc())).toEqual(['w1', 'w2', 'w3'])
  })
  it('gone altogether, the same: the server fills it again', async () => {
    await start(undefined, { synced: PROFILE() })
    expect(ids(useStore.getState().S)).toEqual(['w1', 'w2', 'w3'])
    expect(server.sent().filter(c => c.deleted)).toEqual([])
  })
})

describe('a record from the server that cannot be read', () => {
  const broken = () => ({ ...PROFILE(), workouts: [PROFILE().workouts[0], { id: 'w2' }, PROFILE().workouts[2]] })
  it('leaves the rest working, is kept, and stays on the server', async () => {
    const { DEF } = await import('./useStore.ts')
    const S0 = { ...clone(DEF), ...PROFILE(), workouts: [PROFILE().workouts[0]] }
    await start(S0, { synced: broken(), known: { ...PROFILE(), workouts: S0.workouts } })
    expect(ids(useStore.getState().S)).toEqual(['w1', 'w3'])
    expect(aside().pieces.map(p => p.key)).toEqual(['workout:w2'])
    await vi.waitFor(() => expect(h.toasts.length).toBe(1))
    useStore.getState().update(S => { S.restSec = 45 })
    await useStore.getState().pushState()
    expect(server.sent().map(c => c.id)).toEqual(['restSec'])
    expect(server.recs.get('workout:w2').deleted).toBe(false)
    // Put right on the server meanwhile: it comes in.
    server.write({ ...server.doc(), workouts: PROFILE().workouts })
    await useStore.getState().pullState()
    expect(ids(useStore.getState().S)).toEqual(['w1', 'w2', 'w3'])
  })
  it('does not take a good copy here with it', async () => {
    const { DEF } = await import('./useStore.ts')
    await start({ ...clone(DEF), ...PROFILE() }, { synced: broken(), known: PROFILE() })
    expect(useStore.getState().S.workouts).toEqual(PROFILE().workouts)
    expect(server.sent()).toEqual([])
  })
})
