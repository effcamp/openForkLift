import assert from 'node:assert/strict'
import { test } from 'node:test'
import { breakingChanges } from './contract-diff.mjs'

const obj = (properties, required = []) => ({ type: 'object', properties, required })
const str = { type: 'string' }
const num = { type: 'number' }
const base = {
  procedures: {
    'food.add': {
      type: 'mutation',
      input: obj({ name: str, grams: { type: 'number', minimum: 0 }, meal: { enum: ['lunch', 'dinner'] }, note: str }, ['name', 'grams']),
      output: obj({ id: str, kind: { enum: ['a', 'b'] }, kcal: num, at: { anyOf: [{ type: 'null' }, str] } }, ['id', 'kind', 'at'])
    },
    ping: { type: 'query', input: null, output: obj({ ok: { type: 'boolean' } }, ['ok']) }
  },
  records: obj({ workouts: { type: 'array', items: obj({ id: str, sets: { type: 'array', items: { $ref: '#/$defs/Set0' } } }, ['id']) } }),
  $defs: { Set0: obj({ w: num, drops: { type: 'array', items: { $ref: '#/$defs/Set0' } } }, ['w']) }
}
const diff = change => {
  const next = JSON.parse(JSON.stringify(base)) // a copy that shares nothing
  change(next, next.procedures['food.add'])
  return breakingChanges(base, next)
}

void test('nothing changed, nothing broke', () => {
  assert.deepEqual(diff(() => {}), [])
})

void test('additions do not break', () => {
  assert.deepEqual(diff((n, add) => {
    n.procedures.more = { type: 'query', input: obj({ x: str }, ['x']), output: {} }
    n.procedures.ping.input = obj({ loud: { type: 'boolean' } })
    add.input.properties.brand = str
    add.input.properties.meal.enum.push('snack')
    add.input.properties.grams = { type: 'number' }
    add.input.required = ['name']
    add.output.properties.brand = str
    add.output.required = ['id', 'kind', 'at', 'kcal']
    n.records.properties.mood = str
    n.$defs.Set0.properties.rpe = num
  }), [])
})

void test('a server that takes less than before breaks older apps', () => {
  assert.deepEqual(diff(n => delete n.procedures.ping), ['ping: removed'])
  assert.deepEqual(diff(n => (n.procedures.ping.type = 'mutation')), ['ping: query → mutation'])
  assert.deepEqual(diff((_, add) => add.input.required.push('note')), ['food.add input.note: required, was optional'])
  assert.deepEqual(diff((_, add) => { add.input.properties.unit = str; add.input.required.push('unit') }), ['food.add input.unit: required, was not there'])
  assert.deepEqual(diff((_, add) => delete add.input.properties.note), ['food.add input.note: removed'])
  assert.deepEqual(diff((_, add) => (add.input.properties.grams.minimum = 1)), ['food.add input.grams: minimum 0 → 1'])
  assert.deepEqual(diff((_, add) => (add.input.properties.note.maxLength = 10)), ['food.add input.note: maxLength none → 10'])
  assert.deepEqual(diff((_, add) => add.input.properties.meal.enum.pop()), ['food.add input.meal: "dinner" is not one of "lunch"'])
  assert.deepEqual(diff((_, add) => (add.input.properties.grams = str)), ['food.add input.grams: number is not one of string'])
  assert.deepEqual(diff(n => (n.procedures.ping.input = obj({ x: str }, ['x']))), ['ping input.x: required, was not there'])
})

void test('an answer an older app cannot read breaks it', () => {
  assert.deepEqual(diff((_, add) => { delete add.output.properties.id; add.output.required.shift() }), ['food.add output.id: removed'])
  assert.deepEqual(diff((_, add) => delete add.output.properties.kcal), ['food.add output.kcal: removed'])
  assert.deepEqual(diff((_, add) => add.output.required.shift()), ['food.add output.id: may be missing now'])
  assert.deepEqual(diff((_, add) => add.output.properties.kind.enum.push('c')), ['food.add output.kind: "c" is not one of "a" | "b"'])
  assert.deepEqual(diff((_, add) => (add.output.properties.kcal = { anyOf: [{ type: 'null' }, num] })), ['food.add output.kcal: null is not one of number'])
})

void test('the stored records count too, through types that hold themselves', () => {
  assert.deepEqual(diff(n => (n.$defs.Set0.properties.w = str)), ['records.workouts[].sets[].w: string is not one of number'])
  assert.deepEqual(diff(n => delete n.$defs.Set0.properties.drops), ['records.workouts[].sets[].drops: removed'])
})
