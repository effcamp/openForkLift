// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { DEF } from '../store/useStore.ts'
import { joinProfile, splitProfile } from './profile-records.ts'
import { mergeStates } from '@forklift/core/sync-merge'
import { exportBackupZip, readBackupFile } from './backup-media.ts'
import { createMediaStore, memoryBackend } from './media-store.ts'
import { restSecFor } from '@forklift/core/supersetFlow'
// A profile as this app takes it from the server: through its records, laid over the defaults.
const fromServer = S => Object.assign(JSON.parse(JSON.stringify(DEF)), joinProfile(splitProfile(JSON.parse(JSON.stringify(S)))))

/* DATA SAFETY for an exercise's own "No timer" (Discord lajawi): one optional `restOff: true` on a
   routine entry and a session target. Nothing existing changes meaning: a 0 or missing restSec
   still follows the default. A profile with it keeps it through loading, merging, backups and plan
   files; an app from before it reads such an exercise as following the default, as it always did. */
const OLD = () => ({
  _ts: 1760000000000, unit: 'kg',
  routines: [{ id: 'r1', name: 'Upper', _ts: 7, ex: [
    { id: '0025', sets: 3, reps: 8, weight: 60, restSec: 150 },
    { id: '0098', sets: 3, reps: 10, weight: 20 },
  ] }],
  week: { 1: ['r1'] }, workouts: [],
})
const NEW = () => {
  const S = OLD()
  S.routines[0].ex[1] = { ...S.routines[0].ex[1], restOff: true }
  return S
}

describe('an exercise on "No timer"', () => {
  it('loads with it and keeps it through a merge with a copy from before it', () => {
    expect(fromServer(NEW()).routines).toEqual(NEW().routines)
    const m = mergeStates({ ...NEW(), routines: [{ ...NEW().routines[0], _ts: 99 }] }, OLD())
    expect(m.routines[0].ex[1].restOff).toBe(true)
  })
  it('reads the way an older app would where restOff is unknown: like the default', () => {
    // What v1.4.2 resolved for an exercise without a rest of its own.
    const { restOff: _off, ...asOld } = NEW().routines[0].ex[1]
    expect(restSecFor([{ target: asOld, sets: [] }], [0], 90)).toBe(90)
    expect(restSecFor([{ target: NEW().routines[0].ex[1], sets: [] }], [0], 90)).toBe(0)
  })
})
