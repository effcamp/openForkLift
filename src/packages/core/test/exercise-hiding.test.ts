import { describe, expect, test } from 'vitest'
import {
  applyHidePatch,
  hiddenExercises,
  hiddenIds,
  hidePatch,
  hideRulePatch,
  isHidden,
  parseRuleKey,
  ruleKey,
  undoPatch,
  unhideAllPatch,
  unhidePatch,
  unhideRulePatch,
  visibleExercises,
  type HideState
} from '../exercise-hiding.ts'
import { allExercises, CATALOGUE, EXIDX } from '../exercises.ts'
import { mergeStates } from '../sync-merge.ts'

const BENCH = '0025'
const YOGA = CATALOGUE.filter(e => e.cat === 'yoga')
const YOGA_ONE = YOGA[0]?.id ?? ''
const draft = (S: HideState = {}): HideState => JSON.parse(JSON.stringify(S)) as HideState
const apply = (S: HideState, p: Parameters<typeof applyHidePatch>[1]) => {
  const d = draft(S)
  applyHidePatch(d, p)
  return d
}

describe('rule keys', () => {
  test('are the same whatever order the picks were made in, and read back', () => {
    const a = ruleKey({ cat: ['yoga', 'stretching'], eq: ['body weight'] })
    expect(a).toBe(ruleKey({ eq: ['body weight'], cat: ['stretching', 'yoga'] }))
    expect(parseRuleKey(a)).toEqual({ cat: ['stretching', 'yoga'], eq: ['body weight'] })
    expect(parseRuleKey(ruleKey({ bp: 'upper legs' }))).toEqual({ bp: 'upper legs' })
  })
  test('an empty filter is no rule, and a key this version cannot read hides nothing', () => {
    expect(ruleKey({})).toBe('')
    expect(parseRuleKey('mood=sad')).toBeNull()
    expect(hiddenIds({ exHideRules: { 'mood=sad': { hidden: true, _ts: 1 } } }).size).toBe(0)
  })
})

describe('hiding', () => {
  test('nothing is hidden at first', () => {
    expect(visibleExercises({})).toHaveLength(allExercises({}).length)
    expect(hiddenExercises({})).toEqual([])
  })

  test('one exercise, then Undo', () => {
    const S = apply({}, hidePatch([BENCH], 10))
    expect(isHidden(S, EXIDX[BENCH])).toBe(true)
    expect(visibleExercises(S).some(e => e.id === BENCH)).toBe(false)
    expect(hiddenExercises(S).map(e => e.id)).toEqual([BENCH])
    // History and routines look exercises up by id: still there.
    expect(EXIDX[BENCH]).toBeTruthy()
    const undone = apply(S, undoPatch({}, hidePatch([BENCH], 10), 11))
    expect(isHidden(undone, EXIDX[BENCH])).toBe(false)
    expect(undone.exHidden).toEqual({ [BENCH]: { hidden: null, _ts: 11 } })
  })

  test('a filter as one rule, keeping favourites and used exercises shown', () => {
    const keep = new Set([YOGA_ONE])
    const { patch, hidden, kept } = hideRulePatch({}, { cat: ['yoga'] }, keep, 10)
    expect(hidden).toBe(YOGA.length - 1)
    expect(kept).toBe(1)
    // One record for the rule and one for the exception, not one per exercise.
    expect(Object.keys(patch.exHideRules)).toEqual(['cat=yoga'])
    expect(patch.exHidden).toEqual({ [YOGA_ONE]: { hidden: false, _ts: 10 } })
    const S = apply({}, patch)
    expect(hiddenIds(S).size).toBe(YOGA.length - 1)
    expect(isHidden(S, EXIDX[YOGA_ONE])).toBe(false)
    expect(isHidden(S, EXIDX[BENCH])).toBe(false)
  })

  test('unhiding one exercise under a rule keeps it shown; lifting the rule brings the rest back', () => {
    const S = apply({}, hideRulePatch({}, { cat: ['yoga'] }, new Set(), 10).patch)
    const one = YOGA[3]?.id ?? ''
    const S2 = apply(S, unhidePatch(S, [one], 20))
    expect(isHidden(S2, EXIDX[one])).toBe(false)
    expect(hiddenIds(S2).size).toBe(YOGA.length - 1)
    const S3 = apply(S2, unhideRulePatch('cat=yoga', 30))
    expect(hiddenIds(S3).size).toBe(0)
  })

  test('an exercise hidden on its own stays hidden when a rule over it is lifted', () => {
    let S = apply({}, hidePatch([YOGA_ONE], 5))
    S = apply(S, hideRulePatch(S, { cat: ['yoga'] }, new Set(), 10).patch)
    S = apply(S, unhideRulePatch('cat=yoga', 20))
    expect([...hiddenIds(S)]).toEqual([YOGA_ONE])
  })

  test('Unhide all clears every rule and hide', () => {
    let S = apply({}, hidePatch([BENCH], 5))
    S = apply(S, hideRulePatch(S, { cat: ['yoga'] }, new Set(), 10).patch)
    S = apply(S, unhideAllPatch(S, 20))
    expect(hiddenIds(S).size).toBe(0)
  })

  test('your own exercises can be hidden, and merged-away ones never count', () => {
    const mine = { id: 'c_1', n: 'Thing', bp: 'chest', eq: 'band', custom: true }
    const S = apply({ customEx: [mine], exMerged: { [BENCH]: { into: '0043', _ts: 1 } } }, hidePatch(['c_1', BENCH], 5))
    expect([...hiddenIds(S)]).toEqual(['c_1'])
  })
})

describe('sync', () => {
  test('hides and unhides made on two copies merge key by key, the later one winning', () => {
    const base = apply({}, hidePatch([BENCH], 5))
    // Phone: unhides the bench at 20. Desktop: hides all yoga at 15.
    const phone = apply(base, unhidePatch(base, [BENCH], 20))
    const desk = apply(base, hideRulePatch(base, { cat: ['yoga'] }, new Set(), 15).patch)
    const merged = mergeStates({ ...phone, _ts: 20 }, { ...desk, _ts: 15 }) as HideState
    expect(isHidden(merged, EXIDX[BENCH])).toBe(false)
    expect(hiddenIds(merged).size).toBe(YOGA.length)
    const other = mergeStates({ ...desk, _ts: 15 }, { ...phone, _ts: 20 }) as HideState
    expect(hiddenIds(other)).toEqual(hiddenIds(merged))
  })
})
