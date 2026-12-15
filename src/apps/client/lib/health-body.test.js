import { describe, expect, it } from 'vitest'
import { bodyCompSummary, addBodyComp, bodyCompLists, bodyCompKey } from './health-read.ts'
import { mergeStates, STAMPED_MAPS } from '@forklift/core/sync-merge'
import { splitProfile } from './profile-records.ts'
import { bodyCompValue } from '../components/HealthBodyCard.tsx'

// Body composition from the health hub (#197, #589): what a smart scale saved, kept on this phone.
const DAY = 24 * 3600e3
const T = 1_762_400_000_000

describe('body water', () => {
  // #1014: the water a Renpho or a Withings scale saves, in kg like the other masses.
  it('keeps body water as its own kind, in kg and within a plausible range', () => {
    const S = {}
    addBodyComp(S, [
      { kind: 'water', t: T, v: 41.27, id: 'w1' },
      { kind: 'water', t: T - DAY, v: 3, id: 'w2' },
      { kind: 'water', t: T - 2 * DAY, v: 400, id: 'w3' },
    ], { src: 'hc', now: 1 })
    const got = bodyCompLists(S.bodyComp)
    expect(got.water).toEqual([{ t: T, v: 41.27 }])
    expect(bodyCompSummary(got).map(r => r.kind)).toEqual(['water'])
    expect(bodyCompValue('water', 41.27, 'lb')).toEqual({ v: 91, unit: 'lb' })
  })
})

describe('bodyCompSummary', () => {
  it('shows the latest per kind and the change over about a month', () => {
    const s = bodyCompSummary({ fat: [{ t: T - 40 * DAY, v: 21 }, { t: T - 29 * DAY, v: 20 }, { t: T, v: 18.5 }], lean: [{ t: T, v: 60 }] })
    expect(s).toEqual([
      { kind: 'fat', t: T, v: 18.5, change: -1.5 },
      { kind: 'lean', t: T, v: 60, change: null },
    ])
    expect(bodyCompSummary({})).toEqual([])
  })
})

describe('bodyCompValue', () => {
  it('shows masses in the profile unit, fat in percent and BMR in whole kcal', () => {
    expect(bodyCompValue('lean', 60, 'lb')).toEqual({ v: 132.3, unit: 'lb' })
    expect(bodyCompValue('bone', 3.24, 'kg')).toEqual({ v: 3.2, unit: 'kg' })
    expect(bodyCompValue('fat', 18.26, 'kg')).toEqual({ v: 18.3, unit: '%' })
    expect(bodyCompValue('bmr', 1780.4, 'kg')).toEqual({ v: 1780, unit: 'kcal' })
  })
})

describe('S.bodyComp (synced)', () => {
  const T = 1_800_000_000_000
  it('adds each reading once, by its hub id, stamped, skipping own, out-of-range and copied readings', () => {
    const S = {}
    const recs = [
      { kind: 'fat', t: T, v: 18.234, id: 'a' },
      { kind: 'fat', t: T, v: 18.2, id: 'copy-from-another-app' },
      { kind: 'fat', t: T + 1, v: 99, id: 'c' },
      { kind: 'lean', t: T, v: 60, id: 'd', origin: 'io.github.effcamp.forklift' },
      { kind: 'nope', t: T, v: 1, id: 'e' },
    ]
    expect(addBodyComp(S, recs, { src: 'hc', now: 5 })).toEqual([bodyCompKey(recs[0])])
    expect(S.bodyComp[bodyCompKey(recs[0])]).toEqual({ k: 'fat', t: T, v: 18.23, src: 'hc', _ts: 5 })
    expect(addBodyComp(S, recs, { src: 'hc', now: 6 })).toEqual([])
    expect(addBodyComp({}, [], {})).toEqual([])
  })

  it('gives two phones reading the same reading the same key', () => {
    expect(bodyCompKey({ kind: 'fat', id: 'a', t: 1 })).toBe(bodyCompKey({ kind: 'fat', id: 'a', t: 2 }))
    expect(bodyCompKey({ kind: 'fat', id: 'a' })).not.toBe(bodyCompKey({ kind: 'lean', id: 'a' }))
  })

  it('reads back as lists per kind for the summary', () => {
    const S = {}
    addBodyComp(S, [{ kind: 'fat', t: T, v: 18, id: 'b' }, { kind: 'fat', t: T - 1000, v: 19, id: 'a' }], { src: 'hc', now: 1 })
    expect(bodyCompLists(S.bodyComp).fat).toEqual([{ t: T - 1000, v: 19 }, { t: T, v: 18 }])
    expect(bodyCompSummary(bodyCompLists(S.bodyComp))[0]).toMatchObject({ kind: 'fat', v: 18 })
    expect(bodyCompLists(undefined).fat).toEqual([])
  })

  it('syncs: a stamped map, a map_entry record per reading, and a merge keeps both phones\' readings', () => {
    expect(STAMPED_MAPS).toContain('bodyComp')
    const a = { _ts: 2, bodyComp: {} }, b = { _ts: 1, bodyComp: {} }
    addBodyComp(a, [{ kind: 'fat', t: T, v: 18, id: 'x' }], { src: 'hc', now: 2 })
    addBodyComp(b, [{ kind: 'bmr', t: T, v: 1800, id: 'y' }], { src: 'hc', now: 1 })
    expect(Object.keys(mergeStates(a, b).bodyComp)).toHaveLength(2)
    const recs = splitProfile(a).filter(r => r.kind === 'map_entry' && r.id.startsWith('bodyComp:'))
    expect(recs).toHaveLength(1)
  })
})
