// @vitest-environment happy-dom
/* What the store does with a saved copy it cannot read, or only in part (#186): the app starts, the
   original is kept (lib/set-aside.ts), and nothing is deleted on the server for being unreadable
   here. The store reads the saved copy when it is imported, so each test imports it afresh. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SAVE, putOldSave, putSave, saved as inSave, savedCopy, savedRecs } from '../test/utils/saved.ts'

const h = vi.hoisted(() => ({ toasts: [] }))
vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api) }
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
/** The server in step with `synced` (`edited`: the records changed here since), this device's storage holding `saved`, and the app started on it. */
async function start(saved, { synced = null, known = synced, edited = [], owner = ME, before } = {}) {
  vi.resetModules()
  api = (await import('../lib/api.ts')).api
  const { recordServer } = await import('./record-server.test-helper.js')
  if (synced) {
    const { DEF } = await import('./useStore.ts')
    server = recordServer(api, { ...clone(DEF), ...known })
    localStorage.clear()
    if (owner === ME) {
      putSave({ user: { id: ME, name: 'F' } })
      putSave({ owner: ME })
      server.markInStep(ME)
      const { confirmed, ...sync } = savedRecs()
      const pending = Object.fromEntries(edited.map(key => [key, { ...confirmed[key], at: Date.now() }]))
      putSave({ sync: { ...sync, confirmed, pending } })
    }
    before?.()
    if (known !== synced) server.write({ ...clone(DEF), ...synced })
    vi.resetModules()
    const answer = api.getMockImplementation()
    api = (await import('../lib/api.ts')).api
    api.mockImplementation(answer)
  }
  if (typeof saved === 'string') putOldSave({ ...inSave(), S: saved }, { together: true })
  else if (saved !== undefined) putSave({ S: saved })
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
    await start({ ...clone(DEF), ...PROFILE(), workouts: [p.workouts[0], edited, p.workouts[2]] }, { synced: p, edited: ['workout:w2'] })
    expect(server.sent().map(c => [c.id, c.deleted ?? false])).toEqual([['w2', false]])
    expect(server.doc().workouts[1]).toMatchObject({ name: 'Heavy', bw: 80 })
  })
})

describe('a broken piece and the sync around it', () => {
  it('a row left out does not cost the next one of the same day its record', async () => {
    const { DEF } = await import('./useStore.ts')
    const bodyweight = [{ d: '2026-12-01', w: 80 }, { d: '2026-12-01', w: 81 }]
    await start({ ...clone(DEF), ...PROFILE(), bodyweight: [{ d: '2026-12-01', w: 'x' }, bodyweight[1]] }, { synced: { ...PROFILE(), bodyweight } })
    expect(server.sent()).toEqual([])
    expect(useStore.getState().S.bodyweight.map(b => b.ins.map(r => r.w))).toEqual([[80, 81]])
  })

  it('a sign-in does not write the default over a setting it could not read', async () => {
    await start(undefined, { synced: { ...PROFILE(), restSec: { work: 120 } }, owner: 'nobody' })
    useStore.setState({ user: { id: ME } })
    await useStore.getState().adoptProfile(async () => true)
    await useStore.getState().pushState()
    expect(useStore.getState().S.restSec).toBe(90)
    expect(server.doc().restSec).toEqual({ work: 120 })
    useStore.getState().update(S => { S.restSec = 45 })
    await useStore.getState().pushState()
    expect(server.doc().restSec).toBe(45)
  })

  it('a running workout in a kept copy is mended too', async () => {
    const { DEF } = await import('./useStore.ts')
    const active = { id: 'a1', d: '2026-12-05', entries: [null, { id: '0025', sets: [] }] }
    localStorage.clear()
    const kept = { ...clone(DEF), workouts: [], active }
    await start({ ...clone(DEF), ...PROFILE() }, { synced: PROFILE(), before: () => putSave({ stashes: { ['|' + ME]: { server: null, uid: ME, name: 'F', at: 1, state: kept } } }) })
    await useStore.getState().adoptProfile(async () => true)
    expect(useStore.getState().S.active.entries).toEqual([{ id: '0025', sets: [] }])
  })
})

describe('a weigh-in on a day the calendar does not have', () => {
  const good = { id: '2026-12-01.0', d: '2026-12-01', w: 80 }
  const bad = { id: 'b1', d: 'x', w: 79 }
  const day = r => ({ d: r.d, w: r.w, ins: [r] })
  const both = () => ({ ...PROFILE(), bodyweight: [day(good), day(bad)] })
  const days = () => useStore.getState().S.bodyweight.map(b => b.d)
  const kept = () => aside().pieces.map(p => [p.key, p.data])

  it('in the save: the others open, it is kept, and the server keeps its own', async () => {
    const { DEF } = await import('./useStore.ts')
    await start({ ...clone(DEF), ...both() }, { synced: both() })
    expect(days()).toEqual(['2026-12-01'])
    expect(kept()).toEqual([['weigh_in:b1', bad]])
    useStore.getState().update(S => { S.restSec = 45 })
    await useStore.getState().pushState()
    expect(server.sent().map(c => c.id)).toEqual(['restSec'])
    expect(server.recs.get('weigh_in:b1')).toMatchObject({ deleted: false, data: bad })
  })

  it('from the server: the same, and it comes in once it is put right there', async () => {
    const { DEF } = await import('./useStore.ts')
    const known = { ...PROFILE(), bodyweight: [day(good)] }
    await start({ ...clone(DEF), ...known }, { synced: both(), known })
    expect(days()).toEqual(['2026-12-01'])
    expect(kept()).toEqual([['weigh_in:b1', bad]])
    server.write({ ...server.doc(), bodyweight: [day(good), day({ ...bad, d: '2026-12-02' })] })
    await useStore.getState().pullState()
    expect(days()).toEqual(['2026-12-01', '2026-12-02'])
    expect(server.sent()).toEqual([])
  })

  it('in a kept copy: the others come back, and it is kept', async () => {
    const { DEF } = await import('./useStore.ts')
    const state = { ...clone(DEF), ...both(), bodyweight: [day({ ...good, id: 'g2', d: '2026-12-03' }), day(bad)] }
    await start({ ...clone(DEF), ...PROFILE() }, { synced: PROFILE(), before: () => putSave({ stashes: { ['|' + ME]: { server: null, uid: ME, name: 'F', at: 1, state } } }) })
    await useStore.getState().adoptProfile(async () => true)
    expect(days()).toContain('2026-12-03')
    expect(days()).not.toContain('x')
    expect(kept()).toContainEqual(['weigh_in:b1', bad])
  })

  it.each([['has it too', both, false], ['has it not', PROFILE, true]])('in the place of everything comes a backup that %s', async (_, backup, deleted) => {
    const { DEF } = await import('./useStore.ts')
    await start({ ...clone(DEF), ...both() }, { synced: both() })
    const { readBackupFile } = await import('../lib/backup-media.ts')
    const { state, unread } = await readBackupFile(new File([JSON.stringify(backup())], 'backup.json'))
    useStore.getState().importBackup(state, { unread })
    await useStore.getState().pushState()
    expect(days()).toEqual(['2026-12-01'])
    expect(server.recs.get('weigh_in:b1').deleted).toBe(deleted)
  })
})

describe('what was removed in Settings', () => {
  it('does not come back while the server still has it, and is per account', async () => {
    const { setAside, listSetAside, dropSetAside } = await import('../lib/set-aside.ts')
    const broken = [{ key: 'setting:restSec', data: {}, why: '', lost: true, gone: true }]
    expect(setAside(broken, 'server', 'a')).toBe(1)
    expect(setAside(broken, 'server', 'b')).toBe(1)
    dropSetAside('a')
    expect(setAside(broken, 'server', 'a')).toBe(0)
    expect([listSetAside('a').pieces.length, listSetAside('b').pieces.length]).toEqual([0, 1])
  })
  it('a full storage keeps the old copy, which still holds the original', async () => {
    const saved = JSON.stringify({ ...PROFILE(), workouts: [...PROFILE().workouts, { id: 'w9' }] })
    putSave({ S: JSON.parse(saved) })
    const real = localStorage.setItem.bind(localStorage)
    const full = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (k === 'gym_set_aside') throw new DOMException('full', 'QuotaExceededError')
      real(k, v)
    })
    const S = await start()
    expect(ids(S)).toEqual(['w1', 'w2', 'w3'])
    expect(JSON.stringify(savedCopy())).toBe(saved)
    expect(aside().pieces.length).toBe(1)
    full.mockRestore()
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
  it('nor is anything when it is the whole save', async () => {
    await start({ ...PROFILE() }, { synced: PROFILE() })
    await Promise.resolve()
    const text = localStorage.getItem(SAVE).slice(0, -20)
    useStore.setState({ user: null, ready: false })
    localStorage.setItem(SAVE, text)
    vi.resetModules()
    ;({ useStore } = await import('./useStore.ts'))
    expect(useStore.getState().user).toBeNull() // the sign-in screen, and then the server fills it again
    useStore.setState({ ready: true })
    useStore.getState().setUser({ id: ME, name: 'F' }, { adopt: true })
    await useStore.getState().adoptProfile(async () => true)
    await useStore.getState().pushState()
    expect(aside().copies).toEqual([text])
    expect(ids(useStore.getState().S)).toEqual(['w1', 'w2', 'w3'])
    expect(server.sent().filter(c => c.deleted)).toEqual([])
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
