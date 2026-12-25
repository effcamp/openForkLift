// What the scale's card says changed since the weigh-in before (scale-lines.ts, #621): made-up values.
import { expect, it, vi } from 'vitest'
import { takeIn, scaleValues, undoTaken, type WeighInLog } from '@forklift/core/scale-log'
import { weightMoved } from '@forklift/core/bodyweight'
import { addWeighIn, editWeighIn } from '@forklift/core/weigh-ins'
import { instantAt } from '@forklift/core/time'
import type { ShownReading } from '../store/useScale.ts'

vi.mock('../store/useStore.ts', () => ({ useStore: () => undefined }))
vi.mock('./scale-person.ts', () => ({ useScalePerson: () => ({ person: null, missing: [] }) }))
const { scaleChange, scaleLines } = await import('./scale-lines.ts')
type ChangeFor = Parameters<typeof scaleChange>[1]

const BODY = { fat: 22.4, water: 55.6, muscle: 41.9, bone: 3.31, lean: 58.2, bmi: 24.5, bmr: 1602 }
const LATER = { fat: 22.1, water: 55.9, muscle: 42.1, bone: 3.31, lean: 58.12, bmi: 24.4, bmr: 1590 }
const read = (d: string, at: string, kg: number, body: ShownReading['body'], ohm = 500): ShownReading => ({
  kg,
  ohm,
  ...(body ? { body } : {}),
  mine: true,
  at: instantAt(d, at),
  fate: 'saved',
  before: null
})
const save = (log: WeighInLog, r: ShownReading) =>
  takeIn(log, [{ t: r.at, kg: r.kg, src: 'scale', values: scaleValues(r) }], { again: true })
const logOf = (unit: 'kg' | 'lb', ...readings: ShownReading[]): ChangeFor => {
  const log: ChangeFor = { unit, heightCm: 175 }
  for (const r of readings) save(log, r)
  return log
}
const texts = (c: ReturnType<typeof scaleChange>) =>
  Object.fromEntries(Object.entries(c?.of ?? {}).map(([k, x]) => [k, (x.up ? '+' : '-') + x.text]))

const before = read('2026-03-01', '07:00', 75, BODY)
const now = read('2026-03-02', '07:05', 74.6, LATER, 507)

it('is the difference of what is shown, in what the line shows', () => {
  const c = scaleChange(now, logOf('kg', before, now))
  expect(c?.d).toBe('2026-03-01')
  expect(c?.weight).toEqual({ up: false, text: '0.4 kg', good: null })
  expect(texts(c)).toEqual({
    fat: '-0.3',
    water: '+0.3',
    muscle: '+0.2',
    lean: '-0.1 kg',
    bmi: '-0.1',
    bmr: '-12 kcal',
    ohm: '+7 Ω'
  })
})

it('speaks pounds, and never contradicts the two numbers', () => {
  const c = scaleChange(now, logOf('lb', before, now))
  expect(c?.weight?.text).toBe('0.8 lb') // 165.3 and 164.5
  expect(c?.of.lean?.text).toBe('0.2 lb') // 128.3 and 128.1
  // Any two weights: today's as it stands on the card less yesterday's as it stood there.
  for (let g = 0; g < 400; g += 7) {
    const a = read('2026-03-01', '07:00', 70 + g / 100, { ...BODY, lean: 50 + g / 77, fat: 20 + g / 61 })
    const b = read('2026-03-02', '07:00', 72.35, { ...BODY, lean: 52.349, fat: 22.049 })
    const change = scaleChange(b, logOf('lb', a, b))
    const [was, is] = [scaleLines(a, 'lb', 175), scaleLines(b, 'lb', 175)]
    for (const kind of ['fat', 'water', 'lean', 'bone', 'bmi'] as const) {
      const n = (lines: typeof is) => lines.find(l => l.kind === kind)?.n ?? NaN
      const x = change?.of[kind]
      expect((x ? parseFloat(x.text) : 0) * (x?.up ? 1 : -1), `${kind} ${g}`).toBeCloseTo(n(is) - n(was), 6)
    }
  }
})

it('colours only what has a direction, the weight and the BMI by the target', () => {
  const log = logOf('kg', before, now)
  const good = (targetW?: number) => {
    const c = scaleChange(now, { ...log, targetW })
    return { weight: c?.weight?.good, ...Object.fromEntries(Object.entries(c?.of ?? {}).map(([k, x]) => [k, x.good])) }
  }
  const same = { fat: true, muscle: true, lean: false, water: null, bmr: null, ohm: null }
  expect(good()).toEqual({ ...same, weight: null, bmi: null })
  expect(good(70)).toEqual({ ...same, weight: true, bmi: true })
  expect(good(80)).toEqual({ ...same, weight: false, bmi: false })
})

it('is never held against itself, also after an Undo and saving it again', () => {
  const log = logOf('kg', now)
  expect(scaleChange(now, log)).toBeNull()
  const full = logOf('kg', before)
  const taken = save(full, now)
  const first = scaleChange(now, full)
  undoTaken(full, taken, now.at + 1000)
  expect(scaleChange({ ...now, fate: 'left', mine: false }, full)).toBeNull()
  save(full, now)
  expect(scaleChange(now, full)).toEqual(first)
  // Nor against an earlier one of the same day.
  const evening = read('2026-03-02', '21:00', 75.4, LATER)
  save(full, evening)
  expect(scaleChange(evening, full)).toMatchObject({ d: '2026-03-01', weight: { up: true, text: '0.4 kg' } })
})

it('has one BMI for one weight, whatever the scale and an older height said', () => {
  const [a, b] = [read('2026-03-01', '07:00', 85.35, { bmi: 26.34 }), read('2026-03-02', '07:00', 85.35, { bmi: 27.9 })]
  const log = { ...logOf('kg', a, b), heightCm: 180 }
  expect(scaleChange(b, log)).toBeNull()
  expect(scaleLines(b, 'kg', 180).map(l => l.value)).toEqual(['26.4', '500'])
  expect(scaleLines(b, 'kg', undefined).map(l => l.value)).toEqual(['27.9', '500'])
})

it('goes by the day it is kept under, also over midnight, moved by hand, or in another time zone', () => {
  // Typed just before midnight: the scale's is the same weigh-in, and stays on that day.
  const late: ChangeFor = { unit: 'kg', bodyweight: [{ d: '2026-02-27', w: 76 }] }
  addWeighIn(late, { d: '2026-03-01', at: '23:58', w: 75.2, t: instantAt('2026-03-01', '23:58') })
  const r = read('2026-03-02', '00:01', 75, BODY)
  save(late, r)
  expect(late.bodyweight).toHaveLength(2)
  expect(scaleChange(r, late)).toMatchObject({ d: '2026-02-27', weight: { up: false, text: '1 kg' } })
  // Moved to the day before.
  const moved = logOf('kg', read('2026-02-28', '07:00', 75.5, BODY), now)
  const id = moved.bodyweight?.at(-1)?.ins?.[0]?.id ?? ''
  editWeighIn(moved, '2026-03-02', id, { d: '2026-03-01' })
  expect(scaleChange(now, moved)?.d).toBe('2026-02-28')
  // Kept under a day that its moment is not on here.
  const away = logOf('kg', before, now)
  const day = away.bodyweight?.at(-1)
  if (day) Object.assign(day, { d: '2026-03-01', ins: day.ins?.map(x => ({ ...x, d: '2026-03-01' })) })
  away.bodyweight = away.bodyweight?.slice(1)
  expect(scaleChange(now, away)).toBeNull()
})

it('says nothing of a question, without an earlier day, or where nothing differs', () => {
  const log = logOf('kg', before)
  expect(scaleChange({ ...now, fate: 'asked', mine: false }, log)).toBeNull()
  expect(scaleChange(now, { unit: 'kg' })).toBeNull()
  expect(scaleChange(now, logOf('kg', read('2026-03-03', '07:00', 80, BODY)))).toBeNull()
  expect(scaleChange(read('2026-03-02', '07:00', 75.02, { ...BODY, fat: 22.41 }), log)).toBeNull()
})

it('goes by the last day with a weight; what it did not measure says nothing', () => {
  const log = logOf('kg', before)
  log.bodyweight?.push({ d: '2026-03-02', w: 75.1 }, { d: '2026-03-03', w: null })
  const c = scaleChange(read('2026-03-04', '07:00', 74.6, LATER), log)
  expect(c).toMatchObject({ d: '2026-03-02', weight: { text: '0.5 kg' } })
  expect(Object.keys(c?.of ?? {})).toEqual(['bmi'])
})

it('takes the value of the day that the profile picks, and the weight as the Body weight card does', () => {
  const evening = read('2026-03-01', '21:00', 76.1, { ...BODY, fat: 23.4, water: 54.6 })
  const say = (bwDaily: string) => {
    const log = { ...logOf('kg'), bwDaily }
    for (const r of [before, evening, now]) save(log, r)
    const c = scaleChange(now, log)
    const [a, b] = log.bodyweight ?? []
    expect(parseFloat(c?.weight?.text ?? '')).toBe(Math.abs(weightMoved(Number(b?.w), Number(a?.w))))
    return [c?.weight?.text, c?.of.fat?.text, c?.of.water?.text]
  }
  expect(say('first')).toEqual(['0.4 kg', '0.3', '0.3'])
  expect(say('last')).toEqual(['1.5 kg', '1.3', '1.3'])
  expect(say('avg')).toEqual(['1 kg', '0.8', '0.8']) // 75.55, shown as 75.6
})

it('is not held against a value of the health hub, whose formula is another', () => {
  const log = logOf('kg', now)
  log.bodyweight?.unshift({ d: '2026-03-01', w: 75 })
  log.bodyComp = { a: { k: 'fat', v: 30, d: '2026-03-01', t: before.at, src: 'hc' } }
  expect(scaleChange(now, log)?.of.fat).toBeUndefined()
})
