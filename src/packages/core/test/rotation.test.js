import { describe, it, expect } from 'vitest'
import { placeAfterEdit, placeOfPass, trainedAhead, scheduleModeOf, queueRecovery, startPass, saveRotation, startNewPass, stopPass, refillAfter, refillIfComplete, restartOnRedo, chooseRotation, chooseFixedWeek, segmentAt, sequenceOf, isSimpleSequence, REST } from '../rotation.ts'
import { queueNext, queueRemaining, queueView } from '../queue.ts'
import { effectiveRoutineIds } from '../history.ts'
import { planDay } from '../day-plans.ts'
import { addDays } from '../time.ts'

const routines = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }, { id: 'own', name: 'Core' }]
const TODAY = '2026-09-12'
const NOW = Date.parse(TODAY + 'T10:00:00')

// today/now are passed straight into the functions under test (see rotation.ts), so none of
// this needs the system clock or fake timers at all.
const S = (over = {}) => ({ routines, workouts: [], week: {}, dayPlan: {}, queue: null, rotation: null, ...over })
// A finished workout on routine `id`, dated `d`. `start` defaults comfortably before NOW — not
// equal to it — so a fixture accidentally sitting exactly on a new pass's `since` never masks a
// real off-by-one in the boundary it's meant to test.
const w = (id, d, start = NOW - 1000) => ({ id: 'w-' + id + d, d, start, routineIds: [id], routineId: id, name: routines.find(r => r.id === id).name, entries: [] })
const pass = (ids, over = {}) => ({ ids, since: NOW - 86400000, startsOn: '2026-09-10', label: 'Rotation', ...over })

describe('the selected mode is derived from the live queue', () => {
  it('no usable queue is Fixed Week; a usable one is Rotation', () => {
    expect(scheduleModeOf(S())).toBe('week')
    expect(scheduleModeOf(S({ queue: pass(['a', 'b']) }))).toBe('rotation')
    // a saved rotation alone schedules nothing
    expect(scheduleModeOf(S({ rotation: { id: 'r1', sequence: ['a', 'b'], label: 'Rotation' } }))).toBe('week')
  })

  it('a malformed queue is Week plus recovery, never Rotation', () => {
    const st = S({ queue: { ids: ['gone'], since: NOW } })
    expect(scheduleModeOf(st)).toBe('week')
    expect(queueRecovery(st)).toBe(true)
    expect(queueRecovery(S())).toBe(false)
    expect(queueRecovery(S({ queue: pass(['a']) }))).toBe(false)
    // a week with no date at all (neither startsOn nor since) is one to fix, not a finished one
    expect(queueRecovery(S({ queue: { ids: ['a', 'b'], label: 'W1' } }))).toBe(true)
  })
})

describe('starting a pass from a saved rotation', () => {
  it('starts today, from the rotation ids that still exist, stamped with the rotation id', () => {
    const s = S({ rotation: { id: 'r1', sequence: ['a', 'gone', 'b', 'a'], label: 'My split' } })
    expect(startPass(s, TODAY, NOW)).toBe(true)
    expect(s.queue).toEqual({ ids: ['a', 'b'], since: NOW, startsOn: TODAY, label: 'My split', rotationId: 'r1' })
  })

  it('does nothing when no rotation routine survives', () => {
    const s = S({ rotation: { id: 'r1', sequence: ['gone'], label: 'x' } })
    expect(startPass(s, TODAY, NOW)).toBe(false)
    expect(s.queue).toBe(null)
  })
})

describe('the place of the running part after an edit behind it', () => {
  it('two that are done and swapped leave the next one next, with no rest day before it either', () => {
    const s = { routines: ['a', 'b', 'c', 'd'].map(id => ({ id, name: id, ex: [] })), workouts: [], week: {}, dayPlan: {} }
    s.rotation = { id: 'r', sequence: ['a', 'b', 'c', 'a', 'd'], label: '', at: 3 }
    s.queue = { ids: ['a', 'd'], since: 1, startsOn: '2026-09-07', label: '', rotationId: 'r' }
    saveRotation(s, ['a', 'c', 'b', 'a', 'd'], '', '2026-09-07', 2)
    expect([s.rotation.at, s.queue.ids]).toEqual([3, ['a', 'd']])
  })

  it('holds for every small loop: swapping, taking out or putting in what is behind', () => {
    const loops = ['a', 'b', 'c', REST].reduce((all, _, l) => {
      const longer = all.filter(x => x.length === l + 1).flatMap(x => ['a', 'b', 'c', REST].map(id => [...x, id]))
      return [...all, ...longer]
    }, ['a', 'b', 'c', REST].map(id => [id]))
    const wrong = []
    for (const old of loops) {
      if (old.every(id => id === REST)) continue
      const starts = new Set()
      for (let at = segmentAt(old, 0).start; !starts.has(at); at = segmentAt(old, segmentAt(old, at).next).start) starts.add(at)
      for (const at of starts) for (let i = 0; i < at; i++) {
        const without = old.filter((_, k) => k !== i)
        const edits = [[without, at - 1], [[...old.slice(0, i), 'new', ...old.slice(i)], at + 1]]
        for (let j = i + 1; j < at; j++) edits.push([old.map((id, k) => (k === i ? old[j] : k === j ? old[i] : id)), at])
        for (const [seq, want] of edits)
          if (segmentAt(seq, placeAfterEdit(old, at, seq)).start !== want) wrong.push([old, at, seq].join(' | '))
      }
    }
    expect(wrong).toEqual([])
  })

  it('a new one put right before the next one comes up, also behind one that only moved', () => {
    const old = ['a', 'b', 'c', 'a', 'd']
    expect(placeAfterEdit(old, 3, ['a', 'b', 'c', 'new', 'a', 'd'])).toBe(3)
    expect(placeAfterEdit(old, 3, ['a', 'c', 'b', 'new', 'a', 'd'])).toBe(3)
  })
})

describe('editing the sequence', () => {
  it('the first save creates the rotation and its pass', () => {
    const s = S()
    saveRotation(s, ['a', 'b', 'c'], 'My split', TODAY, NOW)
    expect(s.rotation.sequence).toEqual(['a', 'b', 'c'])
    expect(s.queue).toEqual({ ids: ['a', 'b', 'c'], since: NOW, startsOn: TODAY, label: 'My split', rotationId: s.rotation.id })
  })

  it('an ordinary edit keeps the pass, so logged progress survives', () => {
    const s = S({
      rotation: { id: 'r1', sequence: ['a', 'b', 'c'], label: 'My split' },
      queue: pass(['a', 'b', 'c'], { rotationId: 'r1' }),
      workouts: [w('a', '2026-09-11')],
    })
    saveRotation(s, ['c', 'b', 'a', 'own'], 'My split', TODAY, NOW)
    expect(s.queue.since).toBe(NOW - 86400000)
    expect(s.queue.startsOn).toBe('2026-09-10')
    expect(queueRemaining(s, TODAY)).toEqual(['c', 'b', 'own'])   // 'a' is still done
    expect(s.rotation.id).toBe('r1')
  })

  it('saving an externally written queue adopts it: same pass, now carrying the rotation id', () => {
    const s = S({ queue: pass(['a', 'b'], { label: 'US W1' }) })   // no rotationId
    saveRotation(s, ['a', 'b'], 'US W1', TODAY, NOW)
    expect(s.queue.since).toBe(NOW - 86400000)
    expect(s.queue.startsOn).toBe('2026-09-10')
    expect(s.queue.rotationId).toBe(s.rotation.id)
  })

  it('an edit that completes the pass on the spot starts the next one immediately', () => {
    const s = S({
      rotation: { id: 'r1', sequence: ['a', 'b'], label: 'My split' },
      queue: pass(['a', 'b'], { rotationId: 'r1' }),
      workouts: [w('a', '2026-09-11')],   // 'a' already done; removing 'b' would finish the pass
    })
    saveRotation(s, ['a'], 'My split', TODAY, NOW)
    expect(s.rotation.sequence).toEqual(['a'])
    // completing on save immediately starts the next pass — today, since the credit that closed
    // the old one was logged yesterday, not today (the one-day boundary only pushes to tomorrow
    // when today's own workout is what completed the pass).
    expect(s.queue.startsOn).toBe(TODAY)
    expect(queueRemaining(s, TODAY)).toEqual(['a'])
  })

  it('building the loop one routine at a time keeps a session trained today as done', () => {
    // Night QA: Leg Day trained today, then Rotation built as [A], [A,B], [A,B,C]. The first save
    // was complete on the spot, started a strict pass from now, and A read as 'Up next', 0 of 3.
    const s = S({ workouts: [w('a', TODAY)] })
    saveRotation(s, ['a'], 'My split', TODAY, NOW)
    saveRotation(s, ['a', 'b'], 'My split', TODAY, NOW + 1000)
    saveRotation(s, ['a', 'b', 'c'], 'My split', TODAY, NOW + 2000)
    expect(s.queue.strict).toBeUndefined()
    expect(s.queue.startsOn).toBe(TODAY)
    expect(queueView(s, TODAY).items.map(i => i.state)).toEqual(['done', 'next', 'later'])
  })

  it('a removal that completes the pass with today\'s workout starts the next one tomorrow, not strict', () => {
    const s = S({
      rotation: { id: 'r1', sequence: ['a', 'b'], label: 'My split' },
      queue: pass(['a', 'b'], { rotationId: 'r1' }),
      workouts: [w('a', TODAY)],
    })
    saveRotation(s, ['a'], 'My split', TODAY, NOW)
    expect(s.queue.strict).toBeUndefined()
    expect(s.queue.startsOn).toBe('2026-09-13')
    expect(queueView(s, TODAY).waiting).toBe(true)
    expect(queueRemaining(s, TODAY)).toEqual(['a'])
  })

  it('removing a session clears its future pin, but leaves past pins and pins on kept sessions alone', () => {
    const s = S({
      rotation: { id: 'r1', sequence: ['a', 'b', 'c'], label: 'My split' },
      queue: pass(['a', 'b', 'c'], { rotationId: 'r1' }),
      dayPlan: { '2026-09-11': 'b', '2026-09-12': 'c', '2026-09-14': 'a' },
    })
    saveRotation(s, ['a', 'b'], 'My split', TODAY, NOW)   // drops 'c'
    expect(s.dayPlan).toEqual({ '2026-09-11': 'b', '2026-09-14': 'a' })
  })

  it('Start new pass starts now: today is its first day, and nothing logged before counts', () => {
    const base = { rotation: { id: 'r1', sequence: ['a', 'b'], label: 'My split' } }
    const stale = S({ ...base, queue: pass(['a', 'b'], { rotationId: 'r1' }), workouts: [w('a', '2026-09-10'), w('b', '2026-09-10')] })
    startNewPass(stale, TODAY, NOW)
    expect(stale.queue).toMatchObject({ startsOn: TODAY, since: NOW, strict: true })
    // Android QA: A was logged today, then "Start new pass". The pass used to wait for tomorrow
    // ("Next pass starts …" over a pass in progress, Home and Start naming different sessions),
    // and A logged earlier today still read as Done by its name.
    const fresh = S({ ...base, queue: pass(['a', 'b'], { rotationId: 'r1' }), workouts: [w('a', TODAY)] })
    startNewPass(fresh, TODAY, NOW)
    expect(fresh.queue.startsOn).toBe(TODAY)
    const v = queueView(fresh, TODAY)
    expect(v.waiting).toBe(false)
    expect(v.items.map(i => i.state)).toEqual(['next', 'later'])
    expect(queueNext(fresh, TODAY, TODAY)).toBe('a')
    expect(effectiveRoutineIds(fresh, TODAY, TODAY)).toEqual(['a'])
    // a session done after the start moment counts as usual
    fresh.workouts.push(w('a', TODAY, NOW + 60_000))
    expect(queueView(fresh, TODAY).items.map(i => i.state)).toEqual(['done', 'next'])
    expect(effectiveRoutineIds(fresh, TODAY, TODAY)).toEqual(['b'])
  })

  it('Start the loop over during a running workout on a loop routine: that workout counts once finished', () => {
    const s = S({ rotation: { id: 'r1', sequence: ['a', 'b', 'c'], label: 'My split' }, queue: pass(['a', 'b', 'c'], { rotationId: 'r1' }) })
    s.active = { id: 'live', d: TODAY, start: NOW - 600_000, routineIds: ['a'], name: 'A', entries: [] }
    startNewPass(s, TODAY, NOW)
    expect(s.queue.since).toBe(NOW - 600_000)
    s.workouts.push({ ...s.active, end: NOW + 60_000 }); s.active = null
    expect(queueView(s, TODAY).items.map(i => i.state)).toEqual(['done', 'next', 'later'])
    // a past-workout backfill is not a running session: the strict start stays now
    const b = S({ rotation: { id: 'r1', sequence: ['a', 'b'], label: 'My split' }, queue: pass(['a', 'b'], { rotationId: 'r1' }) })
    b.active = { id: 'bf', d: '2026-09-11', start: NOW - 86400000, routineIds: ['a'], backfill: { durationMin: 60 } }
    startNewPass(b, TODAY, NOW)
    expect(b.queue.since).toBe(NOW)
  })

  it('an edit keeps a new pass strict', () => {
    const s = S({ rotation: { id: 'r1', sequence: ['a', 'b'], label: 'My split' }, queue: pass(['a', 'b'], { rotationId: 'r1' }), workouts: [w('a', TODAY)] })
    startNewPass(s, TODAY, NOW)
    saveRotation(s, ['b', 'a'], 'My split', TODAY, NOW + 5000)
    expect(s.queue).toMatchObject({ strict: true, since: NOW, startsOn: TODAY })
    expect(queueRemaining(s, TODAY)).toEqual(['b', 'a'])
  })

  it('Start new pass sweeps the old pass\'s future pins — a stale one would otherwise resurface as open on the new pass', () => {
    const s = S({
      rotation: { id: 'r1', sequence: ['a', 'b'], label: 'My split' },
      queue: pass(['a', 'b'], { rotationId: 'r1' }),
      dayPlan: { '2026-09-13': 'b', '2026-09-11': 'a' },
    })
    startNewPass(s, TODAY, NOW)
    expect(s.dayPlan).toEqual({ '2026-09-11': 'a' })   // dated before today: left alone, already stale on its own
  })
})

describe('stopPass', () => {
  it('clears the queue and sweeps its future pins, leaving the saved sequence untouched', () => {
    const s = S({
      rotation: { id: 'r1', sequence: ['a', 'b'], label: 'My split' },
      queue: pass(['a', 'b'], { rotationId: 'r1' }),
      dayPlan: { '2026-09-13': 'a', '2026-09-10': 'b' },
    })
    stopPass(s, TODAY)
    expect(s.queue).toBe(null)
    expect(s.rotation).toEqual({ id: 'r1', sequence: ['a', 'b'], label: 'My split' })
    expect(s.dayPlan).toEqual({ '2026-09-10': 'b' })   // dated before today: not this pass's business
  })

  it('does nothing to dayPlan when there is no queue to stop', () => {
    const s = S({ dayPlan: { '2026-09-13': 'a' } })
    stopPass(s, TODAY)
    expect(s.queue).toBe(null)
    expect(s.dayPlan).toEqual({ '2026-09-13': 'a' })
  })
})

describe('refilling a completed managed pass', () => {
  const managed = (ids, workouts) => S({
    rotation: { id: 'r1', sequence: ['a', 'b', 'c'], label: 'My split' },
    queue: pass(ids, { rotationId: 'r1' }),
    workouts,
  })

  it('completed in order refills in the same order, starting tomorrow', () => {
    const last = w('c', TODAY)
    const s = managed(['a', 'b', 'c'], [w('a', '2026-09-10'), w('b', '2026-09-11'), last])
    expect(refillAfter(s, last, TODAY, NOW)).toBe(true)
    expect(s.queue).toEqual({ ids: ['a', 'b', 'c'], since: NOW, startsOn: '2026-09-13', label: 'My split', rotationId: 'r1' })
  })

  it('the routine that closed the pass is the one the next pass ends with', () => {
    const last = w('b', TODAY)
    const s = managed(['a', 'b', 'c'], [w('c', '2026-09-10'), w('a', '2026-09-11'), last])
    expect(refillAfter(s, last, TODAY, NOW)).toBe(true)
    expect(s.queue.ids).toEqual(['c', 'a', 'b'])
  })

  it('a merged session credits every matching item; the last one in slot order sets the next pass', () => {
    const merged = { id: 'm', d: TODAY, start: NOW - 1000, routineIds: ['a', 'b'], routineId: 'a', name: 'A + B', entries: [] }
    const s = managed(['c', 'a', 'b'], [w('c', '2026-09-10'), merged])
    expect(refillAfter(s, merged, TODAY, NOW)).toBe(true)
    expect(s.queue.ids).toEqual(['c', 'a', 'b'])   // 'b' closed it, so the next pass ends on 'b'
  })

  it('an incomplete pass is left alone', () => {
    const last = w('a', TODAY)
    const s = managed(['a', 'b', 'c'], [last])
    expect(refillAfter(s, last, TODAY, NOW)).toBe(false)
    expect(s.queue.since).toBe(NOW - 86400000)
  })

  it('a queue without a matching rotationId is never rewritten', () => {
    const last = w('b', TODAY)
    const s = S({
      rotation: { id: 'r1', sequence: ['a', 'b'], label: 'My split' },
      queue: pass(['a', 'b'], { label: 'US W1' }),          // an external planner's pass
      workouts: [w('a', '2026-09-11'), last],
    })
    expect(refillAfter(s, last, TODAY, NOW)).toBe(false)
    expect(s.queue.rotationId).toBe(undefined)
    expect(s.queue.since).toBe(NOW - 86400000)
  })

  it('a queue and a rotation both missing their ids never match by accident', () => {
    // Hardening for the boundary case `!q?.rotationId || !s.rotation?.id`: two undefineds must
    // never read as equal and let an unrelated pass rewrite over someone else's queue.
    const last = w('b', TODAY)
    const s = S({
      rotation: { sequence: ['a', 'b'], label: 'My split' },   // no id
      queue: pass(['a', 'b']),                                 // no rotationId
      workouts: [w('a', '2026-09-11'), last],
    })
    expect(refillAfter(s, last, TODAY, NOW)).toBe(false)
  })

  it('a managed pass that no longer matches its rotation waits for the editor', () => {
    const last = w('b', TODAY)
    const s = S({
      rotation: { id: 'r1', sequence: ['a', 'b', 'c'], label: 'My split' },
      queue: pass(['a', 'b'], { rotationId: 'r1' }),        // not a circular ordering of a,b,c
      workouts: [w('a', '2026-09-11'), last],
    })
    expect(refillAfter(s, last, TODAY, NOW)).toBe(false)
  })

  it('there is no queue to refill without one', () => {
    expect(refillAfter(S(), w('a', TODAY), TODAY, NOW)).toBe(false)
  })

  it('a backfilled finish dated before other logged workouts still starts the new pass after the latest of them', () => {
    const backfilled = w('c', '2026-09-08')
    const s = managed(['a', 'b', 'c'], [w('a', '2026-09-10'), w('b', '2026-09-11'), backfilled])
    expect(refillAfter(s, backfilled, TODAY, NOW)).toBe(true)
    expect(s.queue.startsOn).toBe('2026-09-12')
  })

  it("keeps the days planned ahead: they are the user's plan for the next pass", () => {
    const last = w('c', TODAY)
    const s = managed(['a', 'b', 'c'], [w('a', '2026-09-10'), w('b', '2026-09-11'), last])
    s.dayPlan = { '2026-09-13': 'a', '2026-09-14': 'c', '2026-09-09': 'b' }
    expect(refillAfter(s, last, TODAY, NOW)).toBe(true)
    expect(s.dayPlan).toEqual({ '2026-09-13': 'a', '2026-09-14': 'c', '2026-09-09': 'b' })
  })

  it("uses the rotation's own label, never the closing pass's — an adopted pass's planner name must not repeat on every pass after it", () => {
    const last = w('c', TODAY)
    const s = S({
      rotation: { id: 'r1', sequence: ['a', 'b', 'c'], label: 'Rotation' },
      queue: pass(['a', 'b', 'c'], { rotationId: 'r1', label: 'US W1' }),   // this pass still carries the planner's name
      workouts: [w('a', '2026-09-10'), w('b', '2026-09-11'), last],
    })
    expect(refillAfter(s, last, TODAY, NOW)).toBe(true)
    expect(s.queue.label).toBe('Rotation')
  })

  it('a workout logged with a clock ahead of now does not re-credit the new pass', () => {
    // The bug: `since = Date.now()` at refill time sits before a workout whose own clock (a
    // backfilled entry, or a device a few minutes fast) already reads later — that workout then
    // reads as done in the pass that has not even started yet.
    const last = w('c', TODAY, NOW - 1000)
    const skewed = w('a', '2026-09-11', NOW + 5 * 60000)   // "logged" five minutes ahead of now
    const s = managed(['a', 'b', 'c'], [skewed, w('b', '2026-09-11'), last])
    expect(refillAfter(s, last, TODAY, NOW)).toBe(true)
    expect(queueRemaining(s, TODAY)).toEqual(['a', 'b', 'c'])
    expect(queueView(s, TODAY).waiting).toBe(true)
  })

  it('a workout dated years ahead does not park the next pass on that date', () => {
    // The app refuses a future date, so this came from a device whose calendar is wrong. Read as
    // the day the pass was last credited, it started the next pass the day after it, and the
    // rotation had nothing to do until then.
    const last = w('c', TODAY)
    const stray = w('a', '2099-01-01', Date.parse('2099-01-01T10:00:00'))
    const s = managed(['a', 'b', 'c'], [stray, w('b', '2026-09-11'), last])
    expect(refillAfter(s, last, TODAY, NOW)).toBe(true)
    expect(s.queue.startsOn).toBe('2026-09-13')   // the day after today's finish, not 2099-01-02
    // …and it does not arrive credited either (the DONE RULE stops at today)
    expect(queueRemaining(s, TODAY)).toEqual(['a', 'b', 'c'])
    // with every crediting workout dated that far ahead, the next pass starts today, as an edit's does
    const later = ['a', 'b', 'c'].map(id => w(id, '2099-01-01', Date.parse('2099-01-01T10:00:00')))
    const all = managed(['a', 'b', 'c'], later)
    expect(refillAfter(all, later[2], TODAY, NOW)).toBe(true)
    expect(all.queue.startsOn).toBe(TODAY)
  })

  it('a workout dated tomorrow, from a device in a time zone ahead, still sets the boundary', () => {
    // A day of slack: the next pass starts after it, so that workout never counts for both passes.
    const ahead = w('a', '2026-09-13', NOW - 3600000)
    const s = managed(['a', 'b', 'c'], [ahead, w('b', '2026-09-11'), w('c', TODAY)])
    expect(refillAfter(s, s.workouts[2], TODAY, NOW)).toBe(true)
    expect(s.queue.startsOn).toBe('2026-09-14')
    expect(queueRemaining(s, '2026-09-14')).toEqual(['a', 'b', 'c'])
  })

  it('nor does the refill after a sync merge (refillIfComplete), or an edit that completes the pass', () => {
    const stray = w('a', '2099-01-01', Date.parse('2099-01-01T10:00:00'))
    const merged = managed(['a', 'b', 'c'], [stray, w('b', '2026-09-11'), w('c', TODAY)])
    expect(refillIfComplete(merged, TODAY, NOW)).toBe(true)
    expect(merged.queue.startsOn).toBe('2026-09-13')
    expect(merged.queue.ids).toEqual(['a', 'b', 'c'])   // closed by today's C, not by the stray A
    const edited = managed(['a', 'b', 'c'], [stray, w('b', '2026-09-11'), w('c', TODAY)])
    saveRotation(edited, ['a', 'b', 'c'], 'My split', TODAY, NOW)
    expect(edited.queue.startsOn).toBe('2026-09-13')
  })
})

describe('the finished-workout boundary', () => {
  it('refills from the workout the finish screen actually writes', async () => {
    const { buildCompletedWorkout } = await import('../finish-workout.ts')
    const active = {
      id: 'w1', d: TODAY, start: NOW, routineIds: ['b'], name: 'B',
      entries: [{ id: '0025', sets: [{ w: 60, reps: 5, done: true }] }],
    }
    const done = buildCompletedWorkout(active)
    const s = S({
      rotation: { id: 'r1', sequence: ['a', 'b'], label: 'My split' },
      queue: pass(['a', 'b'], { rotationId: 'r1' }),
      workouts: [w('a', '2026-09-11')],
      // a day planned ahead stays planned: the next pass trains it there
      dayPlan: { '2026-09-13': 'a' },
    })
    s.workouts.push(done)                       // what doFinishWorkout does, in order
    expect(refillAfter(s, done, TODAY, NOW)).toBe(true)
    expect(s.queue.ids).toEqual(['a', 'b'])
    expect(s.queue.startsOn).toBe('2026-09-13')
    // Nothing is due until tomorrow — not because both sessions happen to read as already done
    // (the masked bug: `since` landing exactly on a same-day workout's own `start`), but because
    // the pass has not started yet.
    expect(queueRemaining(s, TODAY)).toEqual(['a', 'b'])
    expect(queueView(s, TODAY).waiting).toBe(true)
    expect(s.dayPlan).toEqual({ '2026-09-13': 'a' })
  })
})

describe('redoing a session restarts the pass from it', () => {
  const H = 3600000
  // The pass began 09-10; a was done 09-10, b 09-11, c is still to do.
  const running = (over = {}) => S({
    rotation: { id: 'r1', sequence: ['a', 'b', 'c'], label: 'My split' },
    queue: pass(['a', 'b', 'c'], { rotationId: 'r1' }),
    workouts: [w('a', '2026-09-10', NOW - 2 * 86400000), w('b', '2026-09-11', NOW - 86400000 + H)],
    ...over,
  })
  const finish = (s, x) => { s.workouts.push(x); return restartOnRedo(s, x, TODAY) }

  it('a redo of a done session starts the pass from it, strict from this workout, plans kept', () => {
    const s = running({ dayPlan: { '2026-09-14': 'c', '2026-09-15': 'a' } })
    const redo = w('a', TODAY, NOW)
    expect(finish(s, redo)).toBe(true)
    expect(s.queue).toEqual({ ids: ['a', 'b', 'c'], since: NOW, startsOn: TODAY, label: 'My split', rotationId: 'r1', strict: true })
    // this workout counts for a, nothing from the old pass does
    expect(queueRemaining(s, TODAY)).toEqual(['b', 'c'])
    expect(s.dayPlan).toEqual({ '2026-09-14': 'c', '2026-09-15': 'a' })
    expect(refillAfter(s, redo, TODAY, NOW)).toBe(false)
  })

  it('redoing b begins the pass at b; several redone at once begin at the earliest in sequence order', () => {
    const s = running()
    expect(finish(s, w('b', TODAY, NOW))).toBe(true)
    expect(s.queue.ids).toEqual(['b', 'c', 'a'])
    const both = running()
    expect(finish(both, { ...w('b', TODAY, NOW), routineIds: ['b', 'a'], name: 'B + A' })).toBe(true)
    expect(both.queue.ids).toEqual(['a', 'b', 'c'])
    expect(queueRemaining(both, TODAY)).toEqual(['c'])
  })

  it('a session still to do only credits', () => {
    const s = running()
    const before = s.queue
    expect(finish(s, w('c', TODAY, NOW))).toBe(false)
    expect(s.queue).toBe(before)
  })

  it('a backdated redo older than a workout of the pass started later only credits', () => {
    const s = running()
    expect(finish(s, w('a', '2026-09-10', NOW - 86400000))).toBe(false)   // before b's start
    expect(s.queue.ids).toEqual(['a', 'b', 'c'])
  })

  it('leaves a planner\'s queue, a loop with rest days and a pass that no longer matches its rotation alone', () => {
    const planner = running({ queue: pass(['a', 'b', 'c']) })
    expect(finish(planner, w('a', TODAY, NOW))).toBe(false)
    const loop = running({ rotation: { id: 'r1', sequence: ['a', 'b', 'c', REST], label: 'My split', at: 0 } })
    expect(finish(loop, w('a', TODAY, NOW))).toBe(false)
    const stale = running({ queue: pass(['a', 'b'], { rotationId: 'r1' }) })
    expect(finish(stale, w('a', TODAY, NOW))).toBe(false)
  })
})

describe('the How you train switch Plan and Settings share', () => {
  const saved = { id: 'r1', sequence: ['a', 'b'], label: 'Rotation' }

  it('Rotation starts a pass from the saved sequence, today, owned by this app', () => {
    const s = S({ rotation: saved })
    expect(chooseRotation(s, TODAY, NOW)).toBe(true)
    expect(s.scheduleMode).toBe('rotation')
    expect(s.queue).toMatchObject({ ids: ['a', 'b'], startsOn: TODAY, rotationId: 'r1' })
  })

  it('Rotation with nothing saved only holds the choice', () => {
    const s = S()
    expect(chooseRotation(s, TODAY, NOW)).toBe(false)
    expect(s.scheduleMode).toBe('rotation')
    expect(s.queue).toBe(null)
  })

  it('Rotation never writes a pass over a malformed queue', () => {
    const s = S({ rotation: saved, queue: { ids: ['gone'], since: NOW } })
    expect(chooseRotation(s, TODAY, NOW)).toBe(false)
    expect(s.queue.ids).toEqual(['gone'])
  })

  it('Fixed week stops this app’s pass, keeps the sequence and the weekdays', () => {
    const s = S({ rotation: saved, queue: pass(['a', 'b'], { rotationId: 'r1' }), week: { 1: ['own'] }, scheduleMode: 'rotation' })
    chooseFixedWeek(s, TODAY)
    expect(s.queue).toBe(null)
    expect(s.scheduleMode).toBe('week')
    expect(s.rotation).toEqual(saved)
    expect(s.week).toEqual({ 1: ['own'] })
  })

  it('Fixed week leaves a planner’s queue alone', () => {
    const s = S({ queue: pass(['a', 'b']) })
    chooseFixedWeek(s, TODAY)
    expect(s.queue.ids).toEqual(['a', 'b'])
    expect(s.scheduleMode).toBe('week')
  })
})

describe('a complete managed pass left behind by a sync merge', () => {
  const managed = (ids, workouts, over = {}) => S({
    rotation: { id: 'r1', sequence: ['a', 'b', 'c'], label: 'My split' },
    queue: pass(ids, { rotationId: 'r1' }),
    workouts, ...over,
  })

  it('refills from the latest workout that credited it', () => {
    // the phone's refill lost to the desktop's older queue: the pass is complete, nothing refilled it
    const s = managed(['a', 'b', 'c'], [w('a', '2026-09-10'), w('c', '2026-09-11'), w('b', TODAY)])
    expect(refillIfComplete(s, TODAY, NOW)).toBe(true)
    expect(s.queue).toEqual({ ids: ['c', 'a', 'b'], since: NOW, startsOn: '2026-09-13', label: 'My split', rotationId: 'r1' })
  })

  it('leaves an incomplete pass, a planner queue and no queue alone', () => {
    const open = managed(['a', 'b', 'c'], [w('a', TODAY)])
    expect(refillIfComplete(open, TODAY, NOW)).toBe(false)
    expect(open.queue.ids).toEqual(['a', 'b', 'c'])
    const planner = managed(['a', 'b', 'c'], [w('a', '2026-09-10'), w('b', '2026-09-11'), w('c', TODAY)], { queue: pass(['a', 'b', 'c']) })
    expect(refillIfComplete(planner, TODAY, NOW)).toBe(false)
    expect(refillIfComplete(S(), TODAY, NOW)).toBe(false)
  })
})

// #536: a loop may hold a routine twice and rest days. It runs as segments, each a pass of the
// queue as before (so queue.ts is untouched); a rest pushes the
// next segment's start back by a day.
describe('rest days and repeats (#536)', () => {
  const loop = (sequence, { rotation, ...over } = {}) => S({ scheduleMode: 'rotation', ...over, rotation: { id: 'r1', sequence, label: 'Loop', ...rotation } })

  it('splits a loop at rests and at a routine already in the segment, wrapping round the end', () => {
    const seq = ['a', 'b', 'c', REST, 'b', 'a', REST, REST]
    expect(segmentAt(seq, 0)).toEqual({ start: 0, ids: ['a', 'b', 'c'], rest: 1, next: 4 })
    expect(segmentAt(seq, 4)).toEqual({ start: 4, ids: ['b', 'a'], rest: 2, next: 0 })
    expect(segmentAt(['a', 'b', 'c', 'b', 'a'], 0).ids).toEqual(['a', 'b', 'c'])
    expect(segmentAt(['a', 'b', 'c', 'b', 'a'], 3)).toEqual({ start: 3, ids: ['b', 'a'], rest: 0, next: 0 })
    expect(segmentAt([REST, 'a', 'b'], 0)).toEqual({ start: 1, ids: ['a', 'b'], rest: 1, next: 1 })
    expect(segmentAt(['a', 'a'], 0)).toEqual({ start: 0, ids: ['a'], rest: 0, next: 1 })
    expect(segmentAt([REST], 0)).toBeNull()
  })

  it('a loop without rests or repeats is simple, and runs exactly as before', () => {
    expect(isSimpleSequence(['a', 'b', 'c'])).toBe(true)
    expect(isSimpleSequence(['a', 'b', 'a'])).toBe(false)
    expect(isSimpleSequence(['a', REST, 'b'])).toBe(false)
  })

  it('keeps repeats and rests of routines that exist, and drops deleted ones', () => {
    expect(sequenceOf(loop(['a', 'gone', REST, 'a']))).toEqual(['a', REST, 'a'])
    expect(sequenceOf(loop([REST, 'gone']))).toEqual([])
  })

  it('saving a loop with a repeat makes the first segment the pass, and keeps the whole loop', () => {
    const s = S()
    saveRotation(s, ['a', 'b', 'c', 'b'], '', TODAY, NOW)
    expect(s.rotation.sequence).toEqual(['a', 'b', 'c', 'b'])
    expect(s.rotation.at).toBe(0)
    expect(s.queue).toMatchObject({ ids: ['a', 'b', 'c'], startsOn: TODAY, since: NOW, rotationId: s.rotation.id })
    expect(queueNext(s, TODAY, TODAY)).toBe('a')
  })

  it('the second B is a session of its own: done in the next segment, not by the first B', () => {
    const s = loop(['a', 'b', 'c', 'b', 'own'], { rotation: { at: 0 } })
    startPass(s, '2026-09-10', NOW - 3 * 86400000)
    const days = ['2026-09-10', '2026-09-11', '2026-09-12']
    s.workouts = [w('a', days[0], NOW - 3 * 86400000 + 1000), w('b', days[1], NOW - 2 * 86400000), w('c', days[2], NOW - 1000)]
    expect(refillAfter(s, s.workouts[2], TODAY, NOW)).toBe(true)
    expect(s.rotation.at).toBe(3)
    expect(s.queue).toMatchObject({ ids: ['b', 'own'], startsOn: '2026-09-13' })
    expect(queueRemaining(s)).toEqual(['b', 'own'])
    expect(queueNext(s, '2026-09-13', '2026-09-13')).toBe('b')
  })

  it('a plan on an earlier segment\'s routine survives the refill, and stopping, restarting or leaving the loop clears it', () => {
    const advanced = () => {
      const s = loop(['a', REST, 'b'], { rotation: { at: 0 } })
      startPass(s, '2026-09-11', NOW - 2 * 86400000)
      s.workouts = [w('a', TODAY)]
      s.dayPlan = { '2026-09-20': 'a', '2026-09-21': 'b', '2026-09-10': 'a', '2026-09-22': 'own' }
      expect(refillAfter(s, s.workouts[0], TODAY, NOW)).toBe(true)
      expect(s.queue.ids).toEqual(['b'])
      expect(s.dayPlan['2026-09-20']).toBe('a')   // refills keep plans
      return s
    }
    // Dated before today, or not a routine of the loop: left alone.
    const left = { '2026-09-10': 'a', '2026-09-22': 'own' }
    const stopped = advanced()
    stopPass(stopped, TODAY)
    expect(stopped.dayPlan).toEqual(left)
    const restarted = advanced()
    startNewPass(restarted, TODAY, NOW)
    expect(restarted.dayPlan).toEqual(left)
    const fixed = advanced()
    chooseFixedWeek(fixed, TODAY)
    expect(fixed.dayPlan).toEqual(left)
  })

  it('saving the loop without a routine clears that routine\'s plans, even from a segment no longer running', () => {
    const advanced = () => {
      const s = loop(['a', REST, 'b'], { rotation: { at: 0 } })
      startPass(s, '2026-09-11', NOW - 2 * 86400000)
      s.workouts = [w('a', TODAY)]
      s.dayPlan = { '2026-09-20': 'a', '2026-09-21': 'b', '2026-09-10': 'a', '2026-09-22': 'own' }
      expect(refillAfter(s, s.workouts[0], TODAY, NOW)).toBe(true)
      expect(s.queue.ids).toEqual(['b'])
      return s
    }
    const kept = { '2026-09-21': 'b', '2026-09-10': 'a', '2026-09-22': 'own' }
    const simple = advanced()
    saveRotation(simple, ['b'], 'Loop', TODAY, NOW)
    expect(simple.dayPlan).toEqual(kept)
    const looped = advanced()
    saveRotation(looped, ['c', REST, 'b'], 'Loop', TODAY, NOW)   // b still runs (at 2)
    expect(looped.queue.ids).toEqual(['b'])
    expect(looped.dayPlan).toEqual(kept)
    // A routine still in the loop keeps its plans.
    const same = advanced()
    saveRotation(same, ['b', REST, 'a'], 'Loop', TODAY, NOW)
    expect(same.dayPlan['2026-09-20']).toBe('a')
  })

  it('a rest day after a segment: the next one starts a day later, and the day in between has no session', () => {
    const s = loop(['a', 'b', REST, 'c'], { rotation: { at: 0 } })
    startPass(s, '2026-09-11', NOW - 2 * 86400000)
    s.workouts = [w('a', '2026-09-11', NOW - 2 * 86400000 + 1000), w('b', TODAY)]
    s.dayPlan = { '2026-09-15': 'a' }
    expect(refillAfter(s, s.workouts[1], TODAY, NOW)).toBe(true)
    expect(s.queue).toMatchObject({ ids: ['c'], startsOn: '2026-09-14' })
    expect(s.dayPlan).toEqual({ '2026-09-15': 'a' })   // a refill keeps the days planned ahead
    expect(queueView(s, '2026-09-13').waiting).toBe(true)
    expect(queueNext(s, '2026-09-13', '2026-09-13')).toBeNull()
    expect(effectiveRoutineIds(s, '2026-09-13', '2026-09-13')).toEqual([])
    expect(queueNext(s, '2026-09-14', '2026-09-14')).toBe('c')
    // and round the end: the rest before 'c' was the only one, so 'a, b' follow 'c' straight away
    s.workouts.push(w('c', '2026-09-14', NOW + 2 * 86400000))
    expect(refillAfter(s, s.workouts.at(-1), '2026-09-14', NOW + 2 * 86400000)).toBe(true)
    expect(s.queue).toMatchObject({ ids: ['a', 'b'], startsOn: '2026-09-15' })
  })

  it('two rest days in a row push it two days', () => {
    const s = loop(['a', REST, REST, 'b'], { rotation: { at: 0 } })
    startPass(s, TODAY, NOW - 1000)
    s.workouts = [w('a', TODAY, NOW)]
    expect(refillAfter(s, s.workouts[0], TODAY, NOW + 1)).toBe(true)
    expect(s.queue).toMatchObject({ ids: ['b'], startsOn: '2026-09-15' })
  })

  it('an edit keeps the running segment and what was logged in it', () => {
    const s = loop(['a', 'b', REST, 'c'], { rotation: { at: 0 } })
    startPass(s, '2026-09-11', NOW - 86400000)
    s.workouts = [w('a', '2026-09-11', NOW - 86400000 + 1000)]
    saveRotation(s, ['a', 'b', 'own', REST, 'c', 'a'], 'Loop', TODAY, NOW)
    expect(s.queue).toMatchObject({ ids: ['a', 'b', 'own'], startsOn: '2026-09-11', since: NOW - 86400000 })
    expect(queueRemaining(s)).toEqual(['b', 'own'])
    expect(s.rotation.sequence).toEqual(['a', 'b', 'own', REST, 'c', 'a'])
  })

  it('a refill only takes a pass that is a part of the loop; another waits for the editor', () => {
    const s = loop(['a', 'b', REST, 'c'], { rotation: { at: 0 }, queue: pass(['b', 'c'], { rotationId: 'r1', startsOn: TODAY, since: NOW - 1 }) })
    s.workouts = [w('b', TODAY, NOW), w('c', TODAY, NOW)]
    expect(refillAfter(s, s.workouts[0], TODAY, NOW + 1)).toBe(false)
  })

  // Two devices trained: the place of the one came with the pass of the other.
  it('the pass says where the loop stands when `at` is another place (#586)', () => {
    const s = loop(['a', 'b', REST, 'c'], { rotation: { at: 0 }, queue: pass(['c'], { rotationId: 'r1', startsOn: TODAY, since: NOW - 1 }) })
    expect(placeOfPass(s)).toBe(3)
    s.workouts = [w('c', TODAY, NOW)]
    expect(refillAfter(s, s.workouts[0], TODAY, NOW + 1)).toBe(true)
    expect([s.queue.ids, s.rotation.at]).toEqual([['a', 'b'], 0])
  })

  it('a part that two devices finished during the rest before it goes on, also without `from` (#586)', () => {
    const s = loop(['a', REST, 'b', 'c'], { rotation: { at: 2 }, queue: pass(['b', 'c'], { rotationId: 'r1', startsOn: '2026-09-14', since: NOW - 5 }) })
    s.workouts = [w('b', TODAY, NOW - 3), w('c', TODAY, NOW - 2)]
    expect(refillIfComplete(s, TODAY, NOW)).toBe(true)
    expect(s.queue.ids).toEqual(['a'])
  })

  it('Start the loop over begins at the first segment, strict', () => {
    const s = loop(['a', 'b', REST, 'c'], { rotation: { at: 3 } })
    startPass(s, TODAY, NOW)
    expect(s.queue.ids).toEqual(['c'])
    startNewPass(s, TODAY, NOW + 5)
    expect(s.rotation.at).toBe(0)
    expect(s.queue).toMatchObject({ ids: ['a', 'b'], strict: true })
  })

  it('a loop of only rests and deleted routines starts nothing', () => {
    const s = loop([REST, 'gone'])
    expect(startPass(s, TODAY, NOW)).toBe(false)
    expect(s.queue).toBeNull()
  })
})

// #586: the loop is trained when there is time, planned ahead by the day, and changed while it runs. None of it may
// make it lose its place. A, B, rest, C, D, rest from Monday the 7th; `days` is what each day from `i` on offers, asked
// on that day itself, as Home and the reminders do.
describe('planning ahead and changing a loop (#586)', () => {
  const four = ['a', 'b', 'c', 'd'].map(id => ({ id, name: id.toUpperCase() }))
  const day = i => addDays('2026-09-07', i)
  const at = i => Date.parse(day(i) + 'T18:00:00')
  const start = (sequence, from = 0) => {
    const s = S({ routines: four, scheduleMode: 'rotation', rotation: { id: 'r1', sequence, label: '', at: from } })
    startPass(s, day(0), at(0) - 1000)
    return s
  }
  // What the finish screen does.
  const train = (s, id, i) => {
    const done = { id: `${id}${i}`, d: day(i), start: at(i), routineIds: [id], name: id.toUpperCase(), entries: [] }
    s.workouts = [...s.workouts, done]
    restartOnRedo(s, done, day(i))
    refillAfter(s, done, day(i), at(i) + 1)
  }
  // What the day sheet does, on day `i`: { day: routine }.
  const plan = (s, days, i = 0) => Object.entries(days).forEach(([d, v]) => planDay(s, day(Number(d)), v, day(i)))
  const edit = (s, seq, i) => saveRotation(s, seq, '', day(i), at(i))
  const days = (s, i, n = 4) =>
    Array.from({ length: n }, (_, k) => effectiveRoutineIds(s, day(i + k), day(i + k)).join('+') || '-').join(' ')
  const LOOP = ['a', 'b', REST, 'c', 'd', REST]
  // A and B trained on Monday and Tuesday: Wednesday is the loop's rest day, then C and D.
  const second = () => {
    const s = start(LOOP)
    train(s, 'a', 0)
    train(s, 'b', 1)
    return s
  }

  describe('days set in advance', () => {
    it('a rest for a later day is that day only, and the loop goes on after it', () => {
      const s = start(LOOP)
      plan(s, { 2: REST })
      expect(days(s, 0)).toBe('a a - a')
      train(s, 'a', 0)
      expect(days(s, 1)).toBe('b - b b')
    })

    it('a routine of a later part is trained on its day, and counts when its part comes up', () => {
      const s = start(LOOP)
      plan(s, { 5: 'c' })
      train(s, 'a', 0)
      expect(days(s, 4)).toBe('b c b b')
      train(s, 'c', 5)
      expect(s.queue.ids).toEqual(['a', 'b'])
      expect(trainedAhead(s)).toEqual(['c'])
      train(s, 'b', 7)
      expect(days(s, 8)).toBe('- d d d')          // the rest day, then D: C is done
      expect(trainedAhead(s)).toEqual([])
      train(s, 'd', 9)
      expect(days(s, 10)).toBe('- a a a')
    })

    it('trained before its day, the day is open again: in the running part, a later one, and over a week\'s end', () => {
      const s = start(LOOP)
      plan(s, { 3: 'b', 5: 'c', 20: 'c' })
      train(s, 'b', 1)
      expect(days(s, 2)).toBe('a a a c')
      train(s, 'c', 4)
      expect(days(s, 5)).toBe('a a a a')
      expect(days(s, 20, 1)).toBe('c')
      expect(Object.keys(s.dayPlan)).toEqual([day(3), day(5), day(20)]) // nothing takes a plan away
      const sunday = start(LOOP)
      plan(sunday, { 7: 'a' })
      train(sunday, 'a', 6)
      expect(days(sunday, 7)).toBe('b b b b')
    })

    it('trained later than planned, it comes up as if it had not been planned', () => {
      const s = start(LOOP)
      plan(s, { 1: 'b' })
      expect(days(s, 0)).toBe('a b a a')
      train(s, 'b', 2)
      expect(days(s, 3)).toBe('a a a a')
    })

    it('a routine done this week can be planned again, and is an extra: the loop keeps its place', () => {
      const s = start(['a', 'b', 'c', 'd'])       // one pass, where a redo starts the round over
      train(s, 'a', 0)
      train(s, 'b', 1)
      plan(s, { 4: 'a' })
      expect(days(s, 2)).toBe('c c a c')
      train(s, 'a', 4)
      expect(days(s, 5)).toBe('c c c c')
    })

    it('a rest by hand on the loop\'s own rest day is one day off; on the day after it, a second', () => {
      const same = start(LOOP)
      plan(same, { 2: REST })
      train(same, 'a', 0)
      train(same, 'b', 1)
      expect(days(same, 2)).toBe('- c c c')
      const after = start(LOOP)
      plan(after, { 3: REST })
      train(after, 'a', 0)
      train(after, 'b', 1)
      expect(days(after, 2)).toBe('- - c c')
    })

    it('a change of mind on the day: another routine, training on a rest, or nothing', () => {
      const other = start(LOOP)
      plan(other, { 0: 'c' })
      train(other, 'a', 0)
      expect(days(other, 1)).toBe('b b b b')
      const rest = second()                        // trains on the loop's rest day
      train(rest, 'c', 2)
      expect(days(rest, 3)).toBe('d d d d')
      const none = start(LOOP)
      plan(none, { 0: 'd' })
      expect(days(none, 1)).toBe('a a a a')
    })
  })

  describe('trained out of order', () => {
    it('a part that was all trained ahead is passed over, with one rest day', () => {
      const s = start(LOOP)
      for (const [id, i] of [['a', 0], ['c', 1], ['d', 2], ['b', 3]]) train(s, id, i)
      expect(s.queue.ids).toEqual(['a', 'b'])
      expect(days(s, 4)).toBe('- a a a')
    })

    it('is remembered over more than one part, and a workout taken away again is not', () => {
      const s = start(['a', REST, 'b', REST, 'c', 'd'])
      train(s, 'c', 0)
      train(s, 'a', 1)
      train(s, 'b', 3)
      expect(days(s, 4)).toBe('- d d d')
      s.workouts = s.workouts.filter(x => x.id !== 'c0')
      expect(days(s, 4)).toBe('- c c c')
    })

    it('a loop saved before this counts from the start of its running part', () => {
      const s = second()
      delete s.queue.from
      train(s, 'a', 3)
      expect(trainedAhead(s)).toEqual(['a'])
      train(s, 'c', 4)
      train(s, 'd', 5)
      expect(days(s, 6)).toBe('- b b b')
    })
  })

  describe('changing the loop', () => {
    it('taking out or moving the rest day the loop begins with keeps the first routine', () => {
      for (const seq of [['a', 'b', REST, 'c', 'd', REST], ['a', 'b', REST, 'c', 'd', REST, REST]]) {
        const s = start([REST, 'a', 'b', REST, 'c', 'd', REST], 1)
        edit(s, seq, 0)
        expect(s.queue.ids).toEqual(['a', 'b'])
        expect(s.rotation.at).toBe(0)
      }
    })

    it('a change in front of the running part leaves it as it is', () => {
      for (const [seq, place] of [
        [['b', REST, 'c', 'd', REST], 2],            // A out
        [[REST, 'c', 'd', REST], 1],                 // A and B out
        [[REST, 'a', 'b', REST, 'c', 'd', REST], 4], // a rest day put in
        [['b', 'a', REST, 'c', 'd', REST], 3],       // A and B swapped
        [['a', 'b', 'd', REST, 'c', 'd', REST], 4]   // another D put in
      ]) {
        const s = second()
        edit(s, seq, 3)
        expect(s.queue.ids).toEqual(['c', 'd'])
        expect(s.rotation.at).toBe(place)
        expect(days(s, 3)).toBe('c c c c')
        train(s, 'c', 3)
        train(s, 'd', 4)
        expect(s.queue.ids[0]).toBe(seq.find(id => id !== REST))
      }
    })

    it('what was done in the running part stays done through a move, an addition and a removal', () => {
      const s = second()
      train(s, 'c', 3)
      edit(s, ['a', 'b', REST, 'd', 'c', REST], 3)
      expect(queueRemaining(s, day(3))).toEqual(['d'])
      edit(s, ['a', 'b', REST, 'd', 'c', 'a', REST], 3)
      expect(queueRemaining(s, day(3))).toEqual(['d', 'a'])
      edit(s, ['a', 'b', REST, 'c', 'a', REST], 3)
      expect(queueRemaining(s, day(3))).toEqual(['a'])
    })

    it('the last rest day taken out during the running part: the loop goes on with what is next, not from the top', () => {
      const s = start(['a', 'b', REST, 'c', 'd'])
      train(s, 'a', 0)
      train(s, 'b', 1)
      edit(s, ['a', 'b', 'c', 'd'], 3)
      expect(s.rotation.at).toBeUndefined()
      expect(days(s, 3)).toBe('c c c c')
      for (const [id, i] of [['c', 3], ['d', 4], ['a', 5], ['b', 6]]) train(s, id, i)
      expect(days(s, 7)).toBe('c c c c')
    })

    it('a rest day taken out while the loop is in it ends it; one put in there makes it longer', () => {
      const out = second()
      edit(out, ['a', 'b', 'c', 'd', REST], 2)
      expect(days(out, 2)).toBe('c c c c')
      const more = second()
      edit(more, ['a', 'b', REST, REST, 'c', 'd', REST], 2)
      expect(days(more, 2)).toBe('- - c c')
      const begun = second()                       // the loop is past it: nothing starts to wait
      edit(begun, ['a', 'b', REST, REST, 'c', 'd', REST], 4)
      expect(days(begun, 4)).toBe('c c c c')
    })

    it('adding to the end of the loop, or moving a routine there, leaves the rest day it is in', () => {
      for (const { seq, i, goesOn } of [{ seq: ['a', 'b', REST], i: 1, goesOn: 3 }, { seq: ['a', 'b', REST, REST], i: 2, goesOn: 4 }]) {
        const s = start(seq)
        train(s, 'a', 0)
        train(s, 'b', 1)
        edit(s, [...seq, 'c'], i)
        expect(s.queue.startsOn).toBe(day(goesOn))
        edit(s, [...seq, 'c', REST], i)            // the rest day after C is another one
        expect(s.queue.startsOn).toBe(day(goesOn))
      }
      const moved = second()
      edit(moved, ['b', REST, 'a', 'c', 'd', REST], 1)
      expect(moved.queue.startsOn).toBe(day(3))
    })

    it('a rest day of a part that was passed over is not the one being waited out', () => {
      const s = start(['a', REST, 'b'])
      train(s, 'a', 0)
      train(s, 'a', 1)
      train(s, 'b', 2)
      expect([s.queue.ids, s.queue.startsOn]).toEqual([['b'], day(3)])
      edit(s, ['a', 'b'], 2)
      expect(days(s, 3)).toBe('b b b b')
    })

    it('the last one to do taken out, the others trained ahead: the rest day stays, and nothing counts twice', () => {
      const ahead = () => {
        const s = start(LOOP)
        for (const [id, i] of [['c', 0], ['a', 1], ['b', 2]]) train(s, id, i)
        expect(days(s, 3)).toBe('- d d d')
        return s
      }
      const out = ahead()
      edit(out, ['a', 'b', REST, 'c', REST], 2)
      const gone = ahead()
      gone.routines = gone.routines.filter(r => r.id !== 'd')
      refillIfComplete(gone, day(2), at(2) + 2)
      for (const s of [out, gone]) {
        expect([s.queue.ids, queueRemaining(s, day(4)), s.queue.startsOn]).toEqual([['a', 'b'], ['a', 'b'], day(4)])
        expect(days(s, 3)).toBe('- a a a')
      }
    })

    it('a routine done in the running part and moved before it comes up in the next round; moved back, it is still done', () => {
      const s = second()
      train(s, 'c', 3)
      edit(s, ['a', 'c', 'b', REST, 'd', REST], 3)
      expect(trainedAhead(s)).toEqual([])
      const back = structuredClone(s)
      edit(back, LOOP, 3)
      expect(queueRemaining(back, day(3))).toEqual(['d'])
      train(s, 'd', 4)
      train(s, 'a', 6)
      expect(days(s, 7)).toBe('c c c c')
    })

    it('the planned day of a routine that is still in the loop stays, whatever part it is in now', () => {
      const s = start(LOOP)
      plan(s, { 5: 'b', 6: 'd' })
      edit(s, ['a', REST, 'b', 'c', REST], 0)
      expect(s.dayPlan).toEqual({ [day(5)]: 'b' })
    })

    it('rest days alone are not saved as a loop', () => {
      const s = start(['a', REST])
      edit(s, [REST], 0)
      expect(s.rotation.sequence).toEqual(['a', REST])
    })

    it('whatever one edit does, the next routine stays next while it is in the loop', () => {
      const seq = [REST, 'a', 'b', REST, 'c', 'd', REST]
      const moved = (from, to) => {
        const next = seq.filter((_, i) => i !== from)
        next.splice(to, 0, seq[from])
        return next
      }
      for (let i = 0; i < seq.length; i++) {
        const out = start(seq, 4)
        edit(out, seq.filter((_, k) => k !== i), 0)
        // Nothing but the next one itself (C, at 4) can take its turn away.
        expect([i, days(out, 0, 1)]).toEqual([i, i === 4 ? 'd' : 'c'])
        for (let to = 0; to < seq.length; to++) {
          const after = moved(i, to)
          const s = start(seq, 4)
          edit(s, after, 0)
          // Only C dragged away, or something dragged right in front of it, comes before it.
          const may = i === 4 || after[after.indexOf('c') - 1] === seq[i] ? ['a', 'b', 'c', 'd'] : ['c']
          expect([i, to, may]).toEqual([i, to, expect.arrayContaining([days(s, 0, 1)])])
        }
      }
    })
  })
})
