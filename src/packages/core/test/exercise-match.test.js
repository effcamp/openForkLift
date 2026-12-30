import { describe, it, expect } from 'vitest'
import { matchExercise, exerciseCandidates } from '../exercise-match.ts'
import { EXIDX } from '../exercises.ts'

// The names other apps actually export, and the catalogue entry each has to land on.
// Everything here was reported as arriving in the app as a *custom* exercise (issue #74):
// the alias table is the intended place to fix that, so these pin it.
const MAPS = {
  Treadmill: '3666',
  'Goblet Squat': '1760',
  Cycling: '2331',
  'Cable Core Pallof Press': '0979',
  Elliptical: '2141',
  'Stationary Bike': '2138',
  // Hevy's vocabulary, from a real export. It writes the equipment in parentheses and says
  // "bicep"/"chest fly" where the catalogue says "biceps"/"fly", so the word-bag lands one
  // word off on every one of these and they arrived as custom exercises.
  'Bicep Curl (Dumbbell)': '0294',
  'Bicep Curl (Cable)': '0868',
  'Chest Fly (Machine)': '0596',
  'Butterfly (Pec Deck)': '0596',
  'Incline Chest Fly (Dumbbell)': '0319',
  'Rear Delt Reverse Fly (Dumbbell)': '0383',
  'Face Pull': '0203',
  'Battle Ropes': '0128',
  'Hack Squat (Machine)': '0743',
  'Seated Cable Row - Bar Grip': '0218',
  'Single Arm Lateral Raise (Cable)': '0192',
  // A second real Hevy export: custom exercises before the alias, or a neighbouring lift.
  'Lu Raises': '10858',
  'Dumbbell Squeeze Press': '3681',
  'Triceps Kickback (Dumbbell)': '0333',
  'Single Arm Lat Pulldown': '1204',
  'Lateral Band Walks': '6607',
  'Frog Pumps (Dumbbell)': '3182',
  'Rear Delt Reverse Fly (Cable)': '0225',
  'Single Arm Cross Cable Extension': '8614',
  'Bayesian Curl': '2656',
  'Floor Press (Dumbbell)': '3668',
  Clamshell: '2461',
  'Single Leg Romanian Deadlift (Dumbbell)': '1757',
}

describe('foreign exercise names resolve to the catalogue', () => {
  for (const [name, id] of Object.entries(MAPS)) {
    it(`maps "${name}" to ${id}`, () => {
      expect(matchExercise(name)).toBe(id)
      expect(EXIDX[id]).toBeTruthy()   // an alias pointing at a dropped id is worse than no alias
    })
  }

  // Equipment qualifiers must still beat the bare alias, or an import files years of
  // dumbbell work under the barbell lift.
  it('keeps the qualified variants distinct', () => {
    expect(matchExercise('Kettlebell Goblet Squat')).toBe('0534')
    expect(matchExercise('Dumbbell Goblet Squat')).toBe('1760')
    expect(matchExercise('Lying Leg Curl')).toBe('0586')
    expect(matchExercise('Seated Leg Curl')).toBe('0599')
  })

  // The word-bag is order-insensitive, which is what lets one alias cover the two ways
  // exporters write the same movement.
  it('ignores word order and case', () => {
    expect(matchExercise('Squat (Barbell)')).toBe(matchExercise('Barbell Squat'))
  })

  // Regression guard for the aliases added above: the common lifts must not have moved.
  it('leaves the established aliases alone', () => {
    expect(matchExercise('Bench Press')).toBe('0025')
    expect(matchExercise('Squat')).toBe('0043')
    expect(matchExercise('Barbell Row')).toBe('0027')
    expect(matchExercise('Deadlift')).toBe('0032')
  })

  it('takes an overhead press as the standing one unless the name says seated', () => {
    for (const name of ['OHP', 'Overhead Press', 'Overhead Press (Barbell)', 'Standing Overhead Press', 'Military Press', 'Strict Press'])
      expect(matchExercise(name), name).toBe('1162')
    for (const name of ['Seated Overhead Press', 'Seated Overhead Press (Barbell)', 'Seated Military Press'])
      expect(matchExercise(name), name).toBe('0091')
    expect(matchExercise('Overhead Press (Dumbbell)')).toBe('0426')
  })

  // SYN rewrote 'machine' -> 'lever' before it ever reached 'smith machine' -> 'smith',
  // so every Smith-machine name arrived as "smith lever ..." and could not match anything
  // in the catalogue. The two rules are order-dependent; this pins the order.
  it('resolves Smith-machine names rather than leaving a stray "lever"', () => {
    expect(matchExercise('Bench Press (Smith Machine)')).toBe('0748')
    expect(matchExercise('Overhead Press (Smith Machine)')).toBe('0766')
    expect(matchExercise('Smith Machine Bench Press')).toBe('0748')
  })

  // The generic machine -> lever rule still has to work on its own.
  it('keeps the plain machine alias working', () => {
    expect(matchExercise('Seated Fly (Machine)')).toBe('0596')
  })

  it('still refuses to guess', () => {
    expect(matchExercise('Some Movement I Invented')).toBe(null)
    expect(matchExercise('')).toBe(null)
  })
})

describe('exerciseCandidates: what a name could mean, for a caller that must not guess', () => {
  it('a curated alias or a unique exact name is the answer', () => {
    expect(exerciseCandidates('dumbbell curl')).toEqual({ id: '0294', candidates: [], kind: 'alias' })
    expect(exerciseCandidates('Bench Press (Barbell)')).toEqual({ id: '0025', candidates: [], kind: 'alias' })
  })
  it('an exact name the catalogue spells twice is every entry, not the first (matchExercise keeps the first)', () => {
    expect(exerciseCandidates('ez barbell spider curl')).toEqual({ id: null, candidates: ['0454', '1628'], kind: 'exact' })
    expect(matchExercise('ez barbell spider curl')).toBe('0454')
  })
  it('several equally near entries are candidates, the closest first', () => {
    // ("plank" was the example until the 1.4.4 importers gave it an alias: the front plank.)
    const r = exerciseCandidates('good morning')
    expect(r).toMatchObject({ id: null, kind: 'near' })
    expect(r.candidates.length).toBeGreaterThan(1)
    expect(r.candidates.every(id => EXIDX[id].n.includes('good morning'))).toBe(true)
  })
  it('nothing near: the entries sharing the most words, at most the limit; nothing at all for no words', () => {
    const r = exerciseCandidates('zercher frobnicate curl', 3)
    expect(r).toMatchObject({ id: null, kind: 'none' })
    expect(r.candidates.length).toBeLessThanOrEqual(3)
    expect(exerciseCandidates('  ')).toMatchObject({ id: null, candidates: [] })
  })
})

