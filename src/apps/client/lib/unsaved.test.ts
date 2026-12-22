// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { sameForm } from './unsaved.ts'

it('a form is the same when what it says is: an empty field is one that is not there', () => {
  expect(sameForm({ name: 'A', brand: '' }, { name: 'A', brand: null })).toBe(true)
  expect(sameForm({ name: 'A', values: { protein: null } }, { name: 'A', values: {} })).toBe(true)
  expect(sameForm([{ key: '1', amount: 2 }], [{ key: '2', amount: 2 }])).toBe(true)
  expect(sameForm({ servings: 2 }, { servings: 3 })).toBe(false)
  expect(sameForm({ cooked: 0 }, { cooked: null })).toBe(false)
  expect(sameForm([{ amount: 2 }], [{ amount: 2 }, { amount: 1 }])).toBe(false)
})
