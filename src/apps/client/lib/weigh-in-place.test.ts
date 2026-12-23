// The way weigh-ins get into the log, over the stand-in of a debug build: the profile itself stays untouched.
import { beforeEach, expect, it, vi } from 'vitest'
import type { ScaleWeighIn } from '@forklift/core/scale-log'
import type * as Lib from './weigh-in-place.ts'

const m = vi.hoisted(() => ({ debug: false, S: {} as Record<string, unknown> }))
vi.mock('./build-info.ts', () => ({ debugBuild: async () => m.debug }))
vi.mock('../store/useStore.ts', () => ({ useStore: { getState: () => ({ S: m.S }) } }))

const T = Date.parse('2026-03-02T08:00:00Z')
const one = (t: number, kg: number): ScaleWeighIn => ({ t, kg, src: 'scale', values: { fat: 20 } })
let lib: typeof Lib
beforeEach(async () => {
  vi.resetModules()
  m.S = { unit: 'kg', bodyweight: [{ d: '2026-03-01', w: 80 }] }
  lib = await import('./weigh-in-place.ts')
})

it('has no place in a release build', async () => {
  m.debug = false
  expect(await lib.weighInPlace()).toBeNull()
})

it('keeps them beside the profile in a debug build', async () => {
  m.debug = true
  const was = structuredClone(m.S)
  const at = await lib.weighInPlace()
  if (!at) throw new Error('no place')
  expect(at.standIn).toBe(true)
  expect(lib.previewImport(at, [one(T, 80)]).added).toHaveLength(1)
  expect(at.log().bodyweight).toHaveLength(1)
  const first = lib.saveWeighIn(at, one(T, 80))
  const many = lib.importWeighIns(at, [one(T, 80), one(T + 86_400_000, 80.5)])
  expect(many).toMatchObject({ known: 1, added: [{ kg: 80.5 }] })
  expect(at.log().bodyweight).toHaveLength(3)
  // What the profile gets meanwhile is under it.
  m.S = { ...m.S, bodyweight: [{ d: '2026-03-01', w: 81 }] }
  expect(at.log().bodyweight?.[0]?.w).toBe(81)
  lib.undoWeighIns(at, [first, many])
  expect(at.log().bodyweight).toHaveLength(1)
  expect(m.S).toEqual({ ...was, bodyweight: [{ d: '2026-03-01', w: 81 }] })
})
