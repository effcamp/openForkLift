// The fixed ids of weigh-ins and measurements that a version up to v0.71 left, or a script writes (reading-ids.ts): two copies
// that never met come to the same ones.
import { describe, expect, it } from 'vitest'
import { fixReadings, fixedIds, isOldName, measurementsWithIds, oldNames } from '../reading-ids.ts'
import { daysFrom, readingRecords, readingsOf } from '../weigh-ins.ts'
import { instantAt } from '../time.ts'

const D = '2026-10-28'
const day = (ins: object[], more: object = {}) => ({ d: D, w: 80, t: 9, ins, ...more })
const a = { id: 'a', at: '07:00', w: 80, t: 5 }
const b = { id: 'b', at: '21:00', w: 82, t: 9 }
const ids = (days: unknown[], mode?: string) => fixedIds(days, mode).map(r => r.id)

describe('a day as it was', () => {
  it('gives each reading its day and what it was called there', () => {
    expect(fixedIds([day([a, b])]).map(r => r.data)).toEqual([
      { ...a, id: `${D}.a`, d: D },
      { ...b, id: `${D}.b`, d: D }
    ])
    expect(fixedIds([{ d: D, w: 80, t: 5, src: 'import' }])).toEqual([
      { id: `${D}.0`, data: { id: `${D}.0`, d: D, w: 80, t: 5, src: 'import' }, from: `${D}|5` }
    ])
  })

  it('comes to the same whatever was edited in between: another reading, the weight, the order', () => {
    const phone = [day([a, { ...b, w: 83, t: 20 }, { id: 'c', at: '12:00', w: 81, t: 21 }], { t: 21 })]
    expect(new Set([...ids(phone), ...ids([day([b, a])])])).toEqual(new Set([`${D}.a`, `${D}.b`, `${D}.c`]))
  })

  it('is left alone once it has them, the very objects', () => {
    const fixed = daysFrom(readingRecords([day([a, b])]), 'first')
    expect(daysFrom(readingRecords(fixed), 'first', fixed)[0]).toBe(fixed[0])
    // One that a script writes among them gets its own.
    expect(ids([...fixed, { d: '2026-10-29', w: 79 }])).toEqual([`${D}.a`, `${D}.b`, '2026-10-29.0'])
  })

  it('keeps what else a day said, with its first reading', () => {
    expect(fixedIds([day([a, b], { mood: 'fine' })]).map(r => (r.data as { mood?: string }).mood)).toEqual([
      'fine',
      undefined
    ])
  })

  it('takes the later of two copies of one reading, and both where nothing says they are one', () => {
    const two = [day([a]), day([{ ...a, w: 79, t: 6 }, b])]
    expect(fixedIds(two).map(r => (r.data as { w: number }).w)).toEqual([79, 82])
    expect(
      ids([
        { d: D, w: 80, t: 1 },
        { d: D, w: 81, t: 2 }
      ])
    ).toEqual([`${D}.0-1`, `${D}.0-2`])
    expect(
      ids([
        { d: D, w: 80, t: 1 },
        { d: D, w: 81, t: 1 }
      ])
    ).toEqual([`${D}.0-1`, `${D}.0-1#2`])
    expect(ids([{ d: D, w: 80, t: 1 }, day([{ id: '0', at: '07:00', w: 80, t: 1 }, b])])).toEqual([`${D}.0`, `${D}.b`])
  })

  it('leaves out what was deleted from it, unless that was edited later, and says what that was', () => {
    const { readings, gone } = fixReadings([{ name: 'x', day: day([a, b], { gone: { a: 4, b: 9, z: 7 } }) }])
    expect(readings.map(r => r.id)).toEqual([`${D}.a`])
    expect(gone).toEqual([
      { id: `${D}.b`, from: 'x' },
      { id: `${D}.z`, from: 'x' }
    ])
  })

  it('takes a weight that its readings do not explain for a correction of the one it showed', () => {
    const edited = day([a, b], { w: 78.04, t: 50 })
    const read = (mode: string) => fixedIds([edited], mode).map(r => r.data as { w: number; t: number })
    expect(read('first')).toMatchObject([
      { w: 78, t: 50 },
      { w: 82, t: 9 }
    ])
    expect(read('last')).toMatchObject([
      { w: 80, t: 5 },
      { w: 78, t: 50 }
    ])
    // Saved again with the same number, or never edited since: nothing.
    expect(fixedIds([day([a, b], { t: 50 })]).map(r => r.data)).toMatchObject([a, b].map(({ id: _, ...r }) => r))
    expect(fixedIds([day([a, b], { w: 70 })]).map(r => r.data)).toMatchObject([{ w: 80 }, { w: 82 }])
  })

  it('with nothing in it is no reading, and what is no day is handed on', () => {
    expect(fixedIds([{ d: D, w: null, t: 3, gone: { a: 3 } }, null])).toEqual([])
    // One that says a weight all the same is a weigh-in.
    expect(ids([day([])])).toEqual([`${D}.0`])
    expect(fixedIds([{ w: 80 }, 'x', day([null as never])]).map(r => r.id)).toEqual(['#0', '#1', `#${D}|9`])
    expect(fixReadings([{ name: 'x', day: day([null as never]) }]).left).toMatchObject([
      { id: `${D}.0`, data: { w: 80 } }
    ])
  })
})

it('a value that is no number and has no text stops nothing, and the others keep their ids', () => {
  const none = JSON.parse('{"toString":1}') as object
  const broken = [
    { d: '2026-10-01', w: none, t: none },
    { d: '2026-10-02', w: none, t: none, ins: [{ id: 'a', w: none, t: none }], gone: { b: none } },
    { d: '2026-10-03', w: 80, t: none, ins: [{ id: none, d: '2026-10-03', at: none, w: 80, t: none }] }
  ]
  for (const mode of ['first', 'avg', 'last']) {
    const all = fixedIds([...broken, day([a, b])], mode)
    expect(all.map(r => r.id)).toEqual(['2026-10-01.0', '2026-10-02.a', '#2026-10-03|', `${D}.a`, `${D}.b`])
    expect(all.slice(3)).toEqual(fixedIds([day([a, b])], mode))
    expect(daysFrom(all, mode).map(x => x.w)).toEqual([null, null, 80, { first: 80, avg: 81, last: 82 }[mode]])
  }
  expect(broken.map(x => readingsOf(x).length)).toEqual([0, 0, 1])
})

it('names a record as it was named: its day and time, and which of two', () => {
  const days = [{ d: D, w: 1, t: 5 }, { d: D, w: 2, t: 5 }, { d: D, w: 3 }, { id: 'own', d: D }, null]
  expect(oldNames(days)).toEqual([`${D}|5`, `${D}|5#2`, D, 'own', '#4'])
  expect([`${D}|5`, `${D}|5#2`, D].map(isOldName)).toEqual([true, true, true])
  expect(['own', `${D}.a`, `${D}.0-1#2`, 'm1'].map(isOldName)).toEqual([false, false, false, false])
})

it('a measurement keeps the name it had, and then never changes it', () => {
  const list = [
    { d: D, t: 5, waist: 80 },
    { d: D, t: 5, waist: 81 }
  ]
  const named = measurementsWithIds(list)
  expect(named.map(x => (x as { id?: string }).id)).toEqual([`${D}|5`, `${D}|5#2`])
  expect(measurementsWithIds(named)).toBe(named)
})

it('a day has one value wherever it is read: a weigh-in without a time comes first, whatever the zone says of when it was typed', () => {
  const typed = { d: D, w: 90, t: instantAt(D, '23:30') }
  const [out] = daysFrom(readingRecords([typed, day([{ id: 'm', at: '08:00', w: 80, t: 5 }])]), 'first')
  expect([out?.w, out?.ins?.map(r => r.w)]).toEqual([90, [90, 80]])
})
