import { afterEach, describe, expect, it } from 'vitest'
import {
  bindOwnExercise, dateLocale, exerciseAsTypedClass, exerciseNameClass, exerciseNameFor, exerciseOwnName,
  exerciseOwnNameClass, t, tn, tnf,
} from './i18n.ts'

describe('t', () => {
  it('shows the text it is given, with the arguments filled in wherever they stand', () => {
    expect(t('Save')).toBe('Save')
    expect(t('{1} of {0}, {1}', 'a', 2)).toBe('2 of a, 2')
  })
  it('puts an argument with a dollar sign in as it is', () => {
    expect(t('Rest. {0} is next', 'Curl $$ set')).toBe('Rest. Curl $$ set is next')
    expect(t('Rest. {0} is next', "Row $& $' $`")).toBe("Rest. Row $& $' $` is next")
  })
  it('reads a missing string as empty text', () => {
    expect(t(undefined)).toBe('')
    expect(t(null)).toBe('')
  })
})

describe('tn and tnf', () => {
  it('one is singular; none, many and a missing count are plural', () => {
    const ex = n => tn('{0} exercise', '{0} exercises', n)
    expect([0, 1, 2, 21].map(ex)).toEqual(['0 exercises', '1 exercise', '2 exercises', '21 exercises'])
    expect(tn('{0} set of {1}', '{0} sets of {1}', 1, 'squat')).toBe('1 set of squat')
  })
  it('tnf shows the count as formatted and picks the form by the number', () => {
    expect(tnf('{0} rep in {1}', '{0} reps in {1}', 1234, '1,234', 'June')).toBe('1,234 reps in June')
    expect(tnf('{0} rep', '{0} reps', 1, '1')).toBe('1 rep')
  })
})

it('dates and numbers are written the British way: day first, 24 hours', () => {
  expect(new Date(2026, 11, 5, 18, 30).toLocaleString(dateLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })).toBe('5 Dec, 18:30')
})

// The catalogue stores its names lower-case and the UI title-cases them with CSS.
describe('exercise names', () => {
  const bench = { id: '0025', n: 'barbell bench press' }
  const own = { id: 'c1', n: 'am Turm', custom: true }
  afterEach(() => bindOwnExercise(ex => ex?.custom === true))

  it('a catalogue name is title-cased, and so is one nobody marked as your own', () => {
    expect(exerciseNameFor(bench)).toBe('barbell bench press')
    expect(exerciseNameClass(bench)).toBe('capitalize')
    expect(exerciseAsTypedClass(bench)).toBe('')
    expect(exerciseNameClass({ id: 'custom-1', n: 'my own press' })).toBe('capitalize')
    expect(exerciseNameClass(undefined)).toBe('capitalize')
    expect(exerciseOwnName(undefined)).toBe('')
  })

  // P10 (1.4.5 UX round): "am Turm" showed as "Am Turm".
  it('never title-cases one of your own exercises', () => {
    expect(exerciseNameClass(own)).toBe('')
    expect(exerciseOwnNameClass(own)).toBe('')
    expect(exerciseAsTypedClass(own)).toBe('nocap')
    // whoever knows better which exercises are the user's own says so (lib/exercises.ts does)
    bindOwnExercise(ex => ex?.id === 'custom-1')
    expect(exerciseNameClass({ id: 'custom-1', n: 'my own press' })).toBe('')
    expect(exerciseNameClass(bench)).toBe('capitalize')
  })
})
