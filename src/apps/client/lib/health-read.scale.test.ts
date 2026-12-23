// The hub's copy of a weigh-in that our own scale, or openScale's history, gave already comes after it.
import { expect, it } from 'vitest'
import { takeIn, type WeighInLog } from '@forklift/core/scale-log'
import { addBodyComp, mergeWeighIns } from './health-read.ts'

const T = Date.parse('2026-10-15T07:00:20Z')
type Hub = Parameters<typeof mergeWeighIns>[1]
const weight = (t: number, kg: number) => [{ id: 'h' + t, t, kg, app: 'com.example.scale' }] as unknown as Hub
const fat = (t: number, v: number) => [{ id: 'f' + t, kind: 'fat', t, v, app: 'com.example.scale' }]
const withOurs = (src: 'scale' | 'openscale') => {
  const S = { unit: 'kg', bodyweight: [], bodyComp: {} } as unknown as WeighInLog
  takeIn(S, [{ t: T, kg: 80.05, src, values: { fat: 20.4, muscle: 43 } }])
  return S as Parameters<typeof mergeWeighIns>[0]
}

it.each(['scale', 'openscale'] as const)('is no second weigh-in beside ours (%s)', src => {
  const S = withOurs(src)
  const was = structuredClone(S)
  mergeWeighIns(S, weight(T + 40_000, 80.1), {})
  addBodyComp(S as Parameters<typeof addBodyComp>[0], fat(T + 40_000, 19.8) as never)
  expect(S).toEqual(was)
})

it('but one of an hour later is, and so is another weight', () => {
  const S = withOurs('scale')
  mergeWeighIns(S, weight(T + 3_600_000, 80.1), {})
  mergeWeighIns(S, weight(T + 120_000, 62), {})
  expect(S.bodyweight?.[0]?.ins).toHaveLength(3)
  expect(addBodyComp(S as Parameters<typeof addBodyComp>[0], fat(T + 3_600_000, 20) as never)).toHaveLength(1)
})
