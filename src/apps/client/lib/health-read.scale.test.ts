// The hub's copy of a weigh-in that our own scale, or openScale's history, gave already comes after it.
import { expect, it } from 'vitest'
import { takeIn } from '@forklift/core/scale-log'
import type { State } from '@forklift/core/model'
import { addWeighIn, dayOf, removeWeighIn, timeOf } from '@forklift/core/weigh-ins'
import { addBodyComp, mergeWeighIns } from './health-read.ts'

const T = Date.parse('2026-10-15T07:00:20Z')
const weight = (t: number, kg: number) => [{ id: 'h' + t, t, kg, app: 'com.example.scale' }]
const fat = (t: number, v: number) => [{ id: 'f' + t, kind: 'fat', t, v, app: 'com.example.scale' }]
const withOurs = (src: 'scale' | 'openscale') => {
  const S: Partial<State> & { unit: 'kg' } = { unit: 'kg', bodyweight: [], bodyComp: {} }
  takeIn(S, [{ t: T, kg: 80.05, src, values: { fat: 20.4, muscle: 43 } }])
  return S
}

it.each(['scale', 'openscale'] as const)('is no second weigh-in beside ours (%s)', src => {
  const S = withOurs(src)
  const was = structuredClone(S)
  mergeWeighIns(S, weight(T + 40_000, 80.1), {})
  addBodyComp(S, fat(T + 40_000, 19.8))
  expect(S).toEqual(was)
})

it('but one of an hour later is, and so is another weight', () => {
  const S = withOurs('scale')
  mergeWeighIns(S, weight(T + 3_600_000, 80.1), {})
  mergeWeighIns(S, weight(T + 120_000, 62), {})
  expect(S.bodyweight?.[0]?.ins).toHaveLength(3)
  expect(addBodyComp(S, fat(T + 3_600_000, 20))).toHaveLength(1)
})

it('nor beside one that was typed from the display of the scale', () => {
  const S = withOurs('scale')
  addWeighIn(S, { d: dayOf(T), at: timeOf(T + 7_200_000), w: 79.8 })
  const was = structuredClone(S)
  mergeWeighIns(S, weight(T + 7_260_000, 79.75), {})
  expect(S).toEqual(was)
})

// A day that v0.71 deleted whole is noted by its date alone.
it('stays away with its whole day, also when there is a new weigh-in on it', () => {
  const day = dayOf(T)
  const S: Partial<State> & { unit: 'kg' } = {
    unit: 'kg',
    bodyweight: [],
    bodyComp: {},
    weighInsGone: { [day]: { _ts: T + 3_600_000 } }
  }
  takeIn(S, [{ t: T + 4_000_000, kg: 81, src: 'scale', values: {} }], { again: true })
  mergeWeighIns(S, weight(T, 80.1), {})
  expect(S.bodyweight?.[0]?.ins).toHaveLength(1)
  expect(addBodyComp(S, fat(T, 19.8))).toEqual([])
  expect(addBodyComp(S, fat(T + 4_000_000, 19.8))).toHaveLength(1)
})

it('stays away with its values once ours was taken back or deleted', () => {
  const S = withOurs('scale')
  removeWeighIn(S, dayOf(T), 's' + T.toString(36))
  mergeWeighIns(S, weight(T + 40_000, 80.1), {})
  expect(addBodyComp(S, fat(T + 40_000, 19.8))).toEqual([])
  expect(S.bodyweight).toEqual([])
})
