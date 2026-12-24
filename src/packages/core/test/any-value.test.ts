import { expect, it } from 'vitest'
import { numberOf, textOf } from '../any-value.ts'

it('answers as Number() and String() do', () => {
  const some: unknown[] = [80, '80', ' 8.5 ', '', 'x', null, undefined, true, [], [80], ['a', 1], {}, NaN]
  for (const v of some) {
    expect(numberOf(v)).toBe(Number(v))
    expect(textOf(v)).toBe(String(v))
  }
})

it('has no number and no text for what those throw on', () => {
  const none = [JSON.parse('{"toString":1}'), Object.create(null), [Object.create(null)]] as unknown[]
  for (const v of none) {
    expect(() => Number(v)).toThrow('primitive value')
    expect([numberOf(v), textOf(v)]).toEqual([Number.NaN, ''])
  }
})
