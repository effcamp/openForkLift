// @vitest-environment happy-dom

/* What stands beside a planned day (`planSince`, core/day-plans.ts) and beside a pass (`queue.from`) goes everywhere the
   profile goes: over a restart of the app, to another device, and out into a backup and in again. Every copy read from
   outside is checked first (lib/saved-data.ts), and what the check doesn't know the shape of it throws away. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast }) } }))

import { planDay } from '@forklift/core/day-plans'
import { effectiveRoutineIds } from '@forklift/core/history'
import { api } from '../lib/api.ts'
import { readBackupFile } from '../lib/backup-media.ts'
import { reopen, savedCopy, useStore } from '../test/utils/saved.ts'
import { DEF } from './profile/defaults.ts'
import { recordServer } from './record-server.test-helper.js'

const clone = v => JSON.parse(JSON.stringify(v))
const THURSDAY = Date.parse('2026-09-10T10:00:00')
const TUESDAY = Date.parse('2026-09-08T18:00:00')
const SATURDAY = '2026-09-12'
const from = { a: TUESDAY - 86400000, b: TUESDAY - 86400000, c: TUESDAY - 86400000 }

// A was trained on Tuesday. Set again for Saturday of the same week, only the note tells that Tuesday's was not it.
const profile = () => ({
  ...clone(DEF),
  routines: ['a', 'b', 'c'].map(id => ({ id, name: id, ex: [] })),
  scheduleMode: 'rotation',
  rotation: { id: 'rot', sequence: ['a', 'b', 'c'], label: '' },
  queue: { ids: ['a', 'b', 'c'], since: TUESDAY - 86400000, startsOn: '2026-09-07', label: '', rotationId: 'rot', from },
  workouts: [{ id: 'w1', d: '2026-09-08', start: TUESDAY, end: TUESDAY + 3600000, routineIds: ['a'], name: 'a', entries: [] }]
})
const planned = () => {
  const S = profile()
  planDay(S, SATURDAY, 'a')
  return S
}
const intact = S => {
  expect(S.dayPlan).toEqual({ [SATURDAY]: 'a' })
  expect(S.planSince).toEqual({ [`${SATURDAY}:a`]: Date.parse('2026-09-10T00:00:00') })
  expect(S.queue.from).toEqual(from)
  expect(effectiveRoutineIds(S, SATURDAY, SATURDAY)).toEqual(['a'])
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(THURSDAY)
  localStorage.clear()
  await reopen()
  api.mockReset()
  toast.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
  useStore.setState({ S: clone(DEF), user: null, ready: false })
})

describe('a day planned again in the week it was trained', () => {
  it('is still planned after a restart, and nothing is said to be unreadable', async () => {
    useStore.setState({ S: profile(), ready: true })
    useStore.getState().update(s => planDay(s, SATURDAY, 'a'))
    await Promise.resolve()
    intact(savedCopy())
    await reopen()
    intact(useStore.getState().S)
    await new Promise(r => setTimeout(r, 20))
    expect(toast).not.toHaveBeenCalled()
  })

  it.each(['with its first pull', 'while it is in step'])('reaches another device %s', async when => {
    const srv = recordServer(api, when === 'while it is in step' ? profile() : planned())
    useStore.setState({ S: clone(DEF), user: { id: 'u-' + when }, ready: true })
    await useStore.getState().pullState()
    if (when === 'while it is in step') {
      srv.write({ ...srv.doc(), ...planned() })
      await useStore.getState().pullState()
    }
    intact(useStore.getState().S)
    expect(srv.sent()).toEqual([])
    expect(toast).not.toHaveBeenCalled()
  })

  it.each([false, true])('comes back out of a backup (merged in: %s)', async merge => {
    const { state } = await readBackupFile(new Blob([JSON.stringify(planned())]))
    if (merge) useStore.setState({ S: { ...clone(DEF), routines: [{ id: 'own', name: 'own', ex: [] }] }, ready: true })
    const asked = await useStore.getState().importConflict(state)
    useStore.getState().importBackup(state, { merge, asked })
    expect(useStore.getState().S.routines).toHaveLength(merge ? 4 : 3)
    intact(useStore.getState().S)
  })
})
