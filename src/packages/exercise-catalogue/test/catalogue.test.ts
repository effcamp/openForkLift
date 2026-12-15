import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  BUILT_IN_VERSION,
  activeCatalogue,
  activeVersion,
  builtInCatalogue,
  builtInTexts,
  isCatalogue,
  isCatalogueTexts,
  setActiveCatalogue
} from '../index.ts'

void test('the built-in copy is a whole catalogue, with its version', () => {
  const c = builtInCatalogue()
  assert.ok(isCatalogue(c))
  assert.equal(c.version, `${c.serial}-${c.hash}`)
  assert.ok(c.exercises.length > 1000)
  assert.equal(new Set(c.exercises.map(e => e.id)).size, c.exercises.length, 'ids are unique')
  for (const [from, to] of Object.entries(c.alias))
    assert.ok(
      c.exercises.some(e => e.id === to),
      `${from} -> ${to}`
    )
})

void test('the built-in texts belong to the same version', async () => {
  const t = await builtInTexts()
  assert.ok(isCatalogueTexts(t))
  assert.equal(t.version, BUILT_IN_VERSION.version)
  assert.ok(Object.keys(t.steps).length > 1000)
})

void test('isCatalogue refuses what a broken download or storage could hold', () => {
  const good = builtInCatalogue()
  assert.equal(isCatalogue(null), false)
  assert.equal(isCatalogue('[]'), false)
  assert.equal(isCatalogue({ ...good, serial: 0 }), false)
  assert.equal(isCatalogue({ ...good, exercises: [] }), false)
  assert.equal(isCatalogue({ ...good, exercises: [{ id: '', n: 'x', sm: [] }] }), false)
  assert.equal(isCatalogue({ ...good, exercises: [{ id: '1', n: 'x' }] }), false)
  assert.equal(isCatalogue({ ...good, alias: null }), false)
})

void test('a catalogue can be chosen only before anything has read one', () => {
  const next = { ...builtInCatalogue(), serial: BUILT_IN_VERSION.serial + 1, version: 'next' }
  assert.equal(setActiveCatalogue(next), true)
  assert.equal(activeVersion().serial, next.serial)
  assert.equal(activeCatalogue(), next)
  assert.equal(setActiveCatalogue(builtInCatalogue()), false, 'too late: already read')
  assert.equal(activeCatalogue(), next)
})
