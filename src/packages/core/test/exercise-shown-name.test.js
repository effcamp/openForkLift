// #903: an exercise shown by one of its other names ("Pec deck" for "lever seated fly"),
// everywhere it is named, while ids, exports and the catalogue title stay what they were.
import { afterEach, expect, it } from 'vitest'
import { registerExerciseAliases, shownNameOf } from '../exercise-aliases.ts'
import { exerciseNameFor, exerciseNameClass, exerciseOwnName } from '../i18n.ts'
import { exerciseNameText } from '../format.ts'
import { CATALOGUE } from '../exercises.ts'

afterEach(() => registerExerciseAliases({}))
const ex = CATALOGUE.find(e => e.id === '1162')

it('shows the picked other name as typed, and the own name again once it leaves the list', () => {
  registerExerciseAliases({ [ex.id]: ['Pec deck', 'Fly'] }, { [ex.id]: 'pec DECK' })
  expect(shownNameOf(ex)).toBe('Pec deck')
  expect(exerciseNameFor(ex)).toBe('Pec deck')
  expect(exerciseNameText(ex)).toBe('Pec deck')
  expect(exerciseNameClass(ex)).toBe('')
  expect(exerciseOwnName(ex)).toBe(ex.n)
  registerExerciseAliases({ [ex.id]: ['Fly'] }, { [ex.id]: 'Pec deck' })
  expect(exerciseNameFor(ex)).toBe(ex.n)
  expect(exerciseNameClass(ex)).toBe('capitalize')
  registerExerciseAliases({ [ex.id]: ['Fly'] }, { [ex.id]: null })
  expect(shownNameOf(ex)).toBeNull()
})

it('works for a custom exercise’s own other names too', () => {
  const c = { id: 'c1', n: 'My press', aliases: ['Viking'], custom: true }
  registerExerciseAliases({}, { c1: 'Viking' })
  expect(exerciseNameFor(c)).toBe('Viking')
})
