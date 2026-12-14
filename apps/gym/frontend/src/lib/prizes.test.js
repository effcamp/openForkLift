import { describe, expect, it } from 'vitest'
import { cleanPrizes, grantPrize, hasPrize, mergePrizes } from './prizes.js'
import { offeredIcons } from './app-icon-variants.js'
import { doorFor, presentFor } from '../seasonal/advent-doors.js'
import { mergeStates } from './sync-merge.js'

describe('presents kept for good', () => {
  it('keeps known ids once each, and nothing else', () => {
    expect(cleanPrizes(['festive-flame', 'x', 'xmas-icon-2026', 'xmas-icon-2026'])).toEqual(['xmas-icon-2026'])
    expect(cleanPrizes('nope')).toBeNull()
    expect(cleanPrizes([])).toBeNull()
  })

  it('given once, merged by union', () => {
    const s = {}
    expect(grantPrize(s, 'xmas-icon-2026')).toBe(true)
    expect(grantPrize(s, 'xmas-icon-2026')).toBe(false)
    expect(grantPrize(s, 'made-up')).toBe(false)
    expect(hasPrize(s, 'xmas-icon-2026')).toBe(true)
    expect(mergePrizes(['xmas-icon-2026'], null)).toEqual(['xmas-icon-2026'])
    expect(mergePrizes(null, undefined)).toBeUndefined()
  })

  it('the Christmas icon is offered only to whoever was given it', () => {
    const dec = new Date(2026, 11, 13)
    expect(offeredIcons(dec, 'default', []).map(v => v.id)).not.toContain('christmas')
    expect(offeredIcons(new Date(2027, 5, 1), 'default', ['xmas-icon-2026']).map(v => v.id)).toContain('christmas')
  })

  it('a present given on one device survives the sync with another', () => {
    const a = { _ts: 2, workouts: [], routines: [] }
    const b = { _ts: 1, workouts: [], routines: [], prizes: ['xmas-icon-2026'] }
    expect(mergeStates(a, b).prizes).toEqual(['xmas-icon-2026'])
    expect(mergeStates(b, a).prizes).toEqual(['xmas-icon-2026'])
  })

  it('2026: a present on the 5th and the 12th, none in later years', () => {
    expect([5, 12, 19].map(d => presentFor(d, 2026))).toEqual(['nutrition', 'icon', null])
    expect(doorFor(12, 2026)).toMatchObject({ kind: 'present', present: 'icon' })
    expect(presentFor(12, 2027)).toBeNull()
    expect(presentFor(19, 2027)).toBeNull()
    expect(presentFor(5, 2025)).toBeNull()
  })
})
