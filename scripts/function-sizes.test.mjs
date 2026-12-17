import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shrunk, sizeOf, tooBig } from './function-sizes.mjs'

void test("reads a function's size from Oxlint's message", () => {
  assert.equal(sizeOf('function `nextPrescription` has a complexity of 182. Maximum allowed is 20.'), 182)
  assert.equal(sizeOf('The function `Stats` has too many lines (870). Maximum allowed is 200.'), 870)
  assert.equal(sizeOf('something else'), null)
})

void test('a new function over the limit fails, next to the ones already known', () => {
  assert.deepEqual(tooBig([25]), [{ size: 25, allowed: 0 }])
  assert.deepEqual(tooBig([90, 25], [90]), [{ size: 25, allowed: 0 }])
})

void test('a known function may shrink but not grow', () => {
  assert.deepEqual(tooBig([88, 40], [90, 40]), [])
  assert.deepEqual(tooBig([91, 40], [90, 40]), [{ size: 91, allowed: 90 }])
})

void test('the slack is measured from the baseline, so it cannot add up', () => {
  assert.deepEqual(tooBig([310], [300], 10), [])
  assert.deepEqual(tooBig([311], [300], 10), [{ size: 311, allowed: 300 }])
})

void test('pruning only lowers the baseline', () => {
  assert.deepEqual(shrunk([95, 30], [90, 40, 25]), [90, 30])
  assert.deepEqual(shrunk([], [90]), [])
})
