import { describe, expect, it } from 'vitest'
import { accessoryRest, compoundRest, defaultRest, warmupRest, warmupRestChoice } from '@forklift/core/rest-defaults'
import { isCompoundEx, isMainLift, liftKindOf, withLiftKind } from '@forklift/core/lift-kind'
import { warmupSource } from '@forklift/core/warmup-ramp'
import { mergeStates, STAMPED_MAPS } from '@forklift/core/sync-merge'
import { checkProfile } from './saved-data.ts'
import { EXIDX } from '@forklift/core/exercises'
import { upcomingSets } from './live-activity.ts'
import { ENTRY_MAPS } from './profile-records.ts'
import type { State } from '@forklift/core/model'

const SQUAT = '0043' // barbell full squat
const CURL = '0031' // barbell curl
const S = (over: Partial<State> = {}): State => ({ unit: 'kg', restSec: 90, workouts: [], routines: [], ...over })

describe('the default rests (#165)', () => {
  it('a squat rests 3:00, a curl 1:30', () => {
    expect(defaultRest(S(), SQUAT)).toBe(180)
    expect(defaultRest(S(), CURL)).toBe(90)
    expect(defaultRest(S(), undefined)).toBe(90)
  })

  it('both follow Settings', () => {
    const s = S({ restSec: 60, compoundRestSec: 240 })
    expect([defaultRest(s, SQUAT), defaultRest(s, CURL)]).toEqual([240, 60])
    expect(compoundRest(S({ compoundRestSec: 0 }))).toBe(0)
    expect(accessoryRest(S({ restSec: 0, compoundRestSec: 180 }))).toBe(0)
  })

  it('never picked, main lifts keep an older profile’s timer off, and its longer rest', () => {
    expect(compoundRest(S({ restSec: 0 }))).toBe(0)
    expect(compoundRest(S({ restSec: 240 }))).toBe(240)
    expect(compoundRest(S({ restSec: 45 }))).toBe(180)
    expect(compoundRest({})).toBe(0)
  })

  it('between warm-ups: half, the same, none, or a time', () => {
    expect(['x', null, undefined, NaN].map(warmupRestChoice)).toEqual(['half', 'half', 'half', 'half'])
    expect(warmupRest(undefined, 180)).toBe(90)
    expect(warmupRest(-1, 180)).toBe(180)
    expect(warmupRest(0, 180)).toBe(0)
    expect(warmupRest(40, 180)).toBe(40)
  })

  it('the lock screen card gives a warm-up its own rest, the last one the work rest', () => {
    const warm = { w: 40, r: 5, done: false, phase: 'warmup' as const }
    const work = { w: 100, r: 5, done: false }
    const active = {
      id: 'a',
      d: '2026-12-15',
      cur: 0,
      entries: [
        { id: SQUAT, sets: [warm, warm, work] },
        { id: CURL, sets: [work] }
      ]
    }
    expect(upcomingSets(S({ active })).map(x => x.restAfter)).toEqual([90, 180, 180, 90])
  })
})

describe('main lift or accessory', () => {
  it('reads the catalogue’s names, however they are spelled', () => {
    const named = (n: string) => Object.values(EXIDX).find(e => e?.n.toLowerCase() === n)?.id
    const compound = [
      'close grip pull up',
      'muscle up',
      'cable bar lateral pulldown',
      'dumbbell lateral lunge',
      'dumbbell twisting bench press'
    ]
    const not = ['scapula push-up', 'dumbbell lateral raise', 'lever leg extension', 'barbell curl']
    for (const n of [...compound, ...not]) expect(named(n), n).toBeTruthy()
    expect(compound.map(n => isCompoundEx(named(n)))).toEqual(compound.map(() => true))
    expect(not.map(n => isCompoundEx(named(n)))).toEqual(not.map(() => false))
  })

  it('your own say wins over the name, and null goes back to it', () => {
    const s = S({ liftKind: withLiftKind(withLiftKind({}, SQUAT, 'accessory', 1), CURL, 'main', 1) })
    expect([isMainLift(s, SQUAT), isMainLift(s, { id: CURL })]).toEqual([false, true])
    expect([defaultRest(s, SQUAT), defaultRest(s, CURL)]).toEqual([90, 180])
    s.liftKind = withLiftKind(s.liftKind, SQUAT, null, 2)
    expect(liftKindOf(s, SQUAT)).toBeNull()
    expect(isMainLift(s, SQUAT)).toBe(isCompoundEx(SQUAT))
  })

  it('reads junk as no say', () => {
    for (const v of [null, 'main', { kind: 'x' }, { kind: 1 }])
      expect(liftKindOf({ liftKind: { [SQUAT]: v } } as unknown as State, SQUAT)).toBeNull()
  })

  it('decides "Auto for compounds" too', () => {
    const s = S({ warmupAuto: 'compounds', liftKind: withLiftKind({}, SQUAT, 'accessory') })
    expect(warmupSource(s, { id: SQUAT, mode: 'reps' }).kind).toBe('none')
    expect(warmupSource(S({ warmupAuto: 'compounds' }), { id: SQUAT, mode: 'reps' }).kind).toBe('auto')
  })

  it('syncs per exercise, the later choice winning, and passes the check on load', () => {
    expect(STAMPED_MAPS).toContain('liftKind')
    expect(ENTRY_MAPS).toContain('liftKind')
    const a = S({ _ts: 100, liftKind: withLiftKind({}, SQUAT, 'accessory', 50) })
    const b = S({
      _ts: 200,
      liftKind: { ...withLiftKind({}, SQUAT, 'main', 10), ...withLiftKind({}, CURL, 'main', 10) }
    })
    const merged = mergeStates(a, b)
    expect([liftKindOf(merged, SQUAT), liftKindOf(merged, CURL)]).toEqual(['accessory', 'main'])
    expect(checkProfile(a).state).toBe(a)
  })
})
