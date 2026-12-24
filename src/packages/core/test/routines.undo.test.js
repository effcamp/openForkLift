// Undo for deleting a routine (Plan's swipe and minus): routineSnapshot takes everything
// deleteRoutine is about to remove, restoreRoutine puts each pointer back where it was.
import { describe, expect, it } from 'vitest'
import { effectiveRoutineIds } from '../history.ts'
import { queueOf, queueRemaining, queueView } from '../queue.ts'
import { refillAfter, segmentAt, startPass, trainedAhead } from '../rotation.ts'
import { addDays } from '../time.ts'
import { deleteRoutine, restoreRoutine, routineSnapshot } from '../routines.ts'

const state = () => ({
  routines: [{ id: 'a', name: 'Push', exercises: [{ id: 'x1', sets: 3 }] }, { id: 'b', name: 'Pull' }, { id: 'c', name: 'Legs' }],
  week: { 1: ['a', 'c'], 3: 'b', 5: ['c', 'a'] },
  dayPlan: { '2026-10-20': 'a', '2026-10-21': 'b' },
  rotation: { sequence: ['c', 'a', 'b'], at: 1 },
  queue: { ids: ['b', 'a'] },
})

describe('routineSnapshot', () => {
  it('records the routine, its list index and every place that names it', () => {
    const snap = routineSnapshot(state(), 'a')
    expect(snap).toEqual({
      routine: { id: 'a', name: 'Push', exercises: [{ id: 'x1', sets: 3 }] },
      index: 0,
      week: { 1: 0, 5: 1 },
      dayPlan: { '2026-10-20': 'a' },
      seqAt: 1,
      queueAt: 1,
      queue: { ids: ['b', 'a'] },
      at: 1,
      logged: [],
    })
  })
  it('copies the routine, so editing the state later does not change the snapshot', () => {
    const S = state()
    const snap = routineSnapshot(S, 'a')
    S.routines[0].exercises[0].sets = 9
    expect(snap.routine.exercises[0].sets).toBe(3)
  })
  it('reads a weekday holding a single id and state without rotation or queue', () => {
    const snap = routineSnapshot({ routines: [{ id: 'b' }], week: { 3: 'b' } }, 'b')
    expect(snap).toMatchObject({ index: 0, week: { 3: 0 }, dayPlan: {}, seqAt: -1, queueAt: -1 })
  })
  it('is null for a routine that is not there', () => {
    expect(routineSnapshot(state(), 'zzz')).toBeNull()
    expect(routineSnapshot({}, 'a')).toBeNull()
  })
})

describe('restoreRoutine', () => {
  it('undoes deleteRoutine exactly', () => {
    const S = state()
    const before = structuredClone(S)
    const snap = routineSnapshot(S, 'a')
    deleteRoutine(S, 'a')
    // deleteRoutine leaves the loop and queue alone; a save in between may have dropped them.
    S.rotation.sequence = S.rotation.sequence.filter(id => id !== 'a')
    S.queue.ids = S.queue.ids.filter(id => id !== 'a')
    expect(restoreRoutine(S, snap)).toBe(true)
    expect(S).toEqual(before)
  })

  it('brings back a weekday the delete emptied', () => {
    const S = { routines: [{ id: 'a' }], week: { 2: ['a'] }, dayPlan: {} }
    const snap = routineSnapshot(S, 'a')
    deleteRoutine(S, 'a')
    expect(S.week).toEqual({})
    restoreRoutine(S, snap)
    expect(S.week).toEqual({ 2: ['a'] })
  })

  it('puts a pointer at the end of a list that got shorter since', () => {
    const S = state()
    const snap = routineSnapshot(S, 'a')
    deleteRoutine(S, 'a')
    S.routines = []
    S.week[5] = []
    restoreRoutine(S, snap)
    expect(S.routines.map(r => r.id)).toEqual(['a'])
    expect(S.week[5]).toEqual(['a'])
  })

  it('does not take over a date that was planned again in the meantime', () => {
    const S = state()
    const snap = routineSnapshot(S, 'a')
    deleteRoutine(S, 'a')
    S.dayPlan['2026-10-20'] = 'c'
    restoreRoutine(S, snap)
    expect(S.dayPlan['2026-10-20']).toBe('c')
  })

  it('does not add the id twice to a list that already has it', () => {
    const S = state()
    const snap = routineSnapshot(S, 'a')
    deleteRoutine(S, 'a')
    expect(S.rotation.sequence).toEqual(['c', 'a', 'b']) // untouched by the delete
    restoreRoutine(S, snap)
    expect(S.rotation.sequence).toEqual(['c', 'a', 'b'])
    expect(S.queue.ids).toEqual(['b', 'a'])
  })

  it('changes nothing when the routine already exists again (another device put it back)', () => {
    const S = state()
    const snap = routineSnapshot(S, 'a')
    const before = structuredClone(S)
    expect(restoreRoutine(S, snap)).toBe(false)
    expect(S).toEqual(before)
  })

  it('refuses a missing snapshot or a state without a routine list', () => {
    expect(restoreRoutine(state(), null)).toBe(false)
    expect(restoreRoutine({}, routineSnapshot(state(), 'a'))).toBe(false)
  })

  it('creates week and dayPlan on a state that lost them', () => {
    const snap = routineSnapshot(state(), 'a')
    const S = { routines: [] }
    expect(restoreRoutine(S, snap)).toBe(true)
    expect(S.week).toEqual({ 1: ['a'], 5: ['a'] })
    expect(S.dayPlan).toEqual({ '2026-10-20': 'a' })
    expect(S.rotation).toBeUndefined()
  })
})

// Bug bash 2026-12-22: Push trained, then Pull, the one up next, deleted: "Round complete" and a rest day, for good.
describe('deleting the last routine still to do in a round of the loop', () => {
  const loop = (sequence, ids, done, at) => ({
    routines: [{ id: 'push', name: 'Push', ex: [] }, { id: 'pull', name: 'Pull', ex: [] }, { id: 'legs', name: 'Legs', ex: [] }],
    week: {}, dayPlan: {}, scheduleMode: 'rotation',
    rotation: { id: 'rot', sequence, label: '', ...(at == null ? {} : { at }) },
    queue: { ids, since: 1000, startsOn: '2026-12-01', label: '', rotationId: 'rot' },
    workouts: done.map((id, i) => ({ id: 'w' + i, d: '2026-12-02', start: 2000 + i, name: id, routineIds: [id], entries: [] })),
  })

  it('starts the next round, the day after the workout that was the last of it', () => {
    const S = loop(['push', 'pull'], ['push', 'pull'], ['push'])
    deleteRoutine(S, 'pull', '2026-12-02')
    expect(queueView(S, '2026-12-02')).toMatchObject({ complete: false, waiting: true, startsOn: '2026-12-03' })
    expect(effectiveRoutineIds(S, '2026-12-03', '2026-12-03')).toEqual(['push'])
  })

  it('starts the next part of a loop with rest days', () => {
    const S = loop(['push', 'pull', 'rest', 'legs'], ['push', 'pull'], ['push'], 0)
    deleteRoutine(S, 'pull', '2026-12-02')
    expect(queueOf(S)).toMatchObject({ ids: ['legs'], startsOn: '2026-12-04' })
  })

  it.each([
    ['today', '2026-12-04', '2026-12-05', '2026-12-05'],
    ['after a rest day still to come', '2026-12-04', '2026-12-03', '2026-12-04'],
  ])('goes on to the next part when the routine was alone between rest days: %s', (_, startsOn, today, from) => {
    const S = loop(['push', 'rest', 'pull', 'rest', 'legs', 'rest'], ['pull'], ['push'], 2)
    S.queue.startsOn = startsOn
    const before = structuredClone(S)
    const snap = routineSnapshot(S, 'pull')
    deleteRoutine(S, 'pull', today)
    expect(queueOf(S)).toMatchObject({ ids: ['legs'], startsOn: from })
    expect(effectiveRoutineIds(S, from, from)).toEqual(['legs'])
    restoreRoutine(S, snap)
    expect(S).toEqual(before)
  })

  it('goes round to the start when nothing comes after it, and stops with no routine left', () => {
    const S = loop(['push', 'rest', 'pull', 'rest'], ['pull'], ['push'], 2)
    Object.assign(S.queue, { startsOn: '2026-12-04', since: 3000 }) // began when Push was done
    deleteRoutine(S, 'pull', '2026-12-04')
    expect(queueOf(S)).toMatchObject({ ids: ['push'], startsOn: '2026-12-04' })
    deleteRoutine(S, 'push', '2026-12-04')
    expect(queueOf(S)).toBe(null)
  })

  it('leaves a round with something else to do, and a planner’s week, as they are', () => {
    const S = loop(['push', 'pull', 'legs'], ['push', 'pull', 'legs'], ['push'])
    const { queue } = structuredClone(S)
    deleteRoutine(S, 'pull', '2026-12-02')
    expect(S.queue).toEqual(queue)
    const planned = loop(['push', 'pull'], ['push', 'pull'], ['push'])
    delete planned.queue.rotationId
    const was = structuredClone(planned.queue)
    deleteRoutine(planned, 'pull', '2026-12-02')
    expect(planned.queue).toEqual(was)
  })

  it.each([
    ['a plain loop', ['push', 'pull'], undefined],
    ['a loop with rest days', ['push', 'pull', 'rest', 'legs'], 0],
  ])('Undo brings the round back as it was: %s', (_, sequence, at) => {
    const S = loop(sequence, ['push', 'pull'], ['push'], at)
    const before = structuredClone(S)
    const snap = routineSnapshot(S, 'pull')
    deleteRoutine(S, 'pull', '2026-12-02')
    expect(restoreRoutine(S, snap)).toBe(true)
    expect(S).toEqual(before)
  })

  it('Undo after a workout of the new round keeps that round, with the routine back in it', () => {
    const S = loop(['push', 'pull', 'legs'], ['push', 'legs', 'pull'], ['push', 'legs'])
    const snap = routineSnapshot(S, 'pull')
    deleteRoutine(S, 'pull', '2026-12-02')
    const { since } = S.queue
    S.workouts.push({ id: 'new', d: '2026-12-03', start: since + 1, name: 'Push', routineIds: ['push'], entries: [] })
    restoreRoutine(S, snap)
    expect(S.queue.since).toBe(since)
    expect(S.queue.ids).toContain('pull')
  })

  // #586: the next part can hold what was trained ahead, which is no workout of the new round.
  const day = i => addDays('2026-09-07', i)
  const running = (sequence, trained, from) => {
    const S = { ...loop(sequence, [], []), queue: null }
    S.routines.push({ id: 'core', name: 'Core', ex: [] })
    startPass(S, day(0), Date.parse(day(0) + 'T06:00:00'))
    trained.forEach((id, i) => finish(S, id, i))
    if (!from) delete S.queue.from
    return S
  }
  const finish = (S, id, i) => {
    const w = { id: id + i, d: day(i), start: Date.parse(day(i) + 'T18:00:00'), name: id, routineIds: [id], entries: [] }
    S.workouts.push(w)
    refillAfter(S, w, day(i), w.start + 1)
  }
  const LOOP = ['push', 'pull', 'rest', 'legs', 'core', 'rest']

  it('Undo brings the round back as it was with a routine trained ahead, and the loop goes on', () => {
    for (const from of [true, false]) {
      const S = running(LOOP, ['push', 'legs'], from)
      const before = structuredClone(S)
      const snap = routineSnapshot(S, 'pull')
      deleteRoutine(S, 'pull', day(2))
      expect(queueRemaining(S, day(2))).toEqual(['core'])
      expect(restoreRoutine(S, snap)).toBe(true)
      expect(S).toEqual(before)
      finish(S, 'pull', 2)
      finish(S, 'core', 4)
      expect([S.queue.ids, S.queue.startsOn]).toEqual([['push', 'pull'], day(6)])
    }
  })

  it('Undo after a workout of the new round puts the routine where the loop has it, so the round can end', () => {
    const S = running(['push', 'pull', 'rest', 'legs', 'rest'], ['push'], true)
    const snap = routineSnapshot(S, 'pull')
    deleteRoutine(S, 'pull', day(1))
    finish(S, 'legs', 2)
    finish(S, 'push', 4)
    restoreRoutine(S, snap)
    expect(S.queue.ids).toEqual(segmentAt(S.rotation.sequence, S.rotation.at).ids)
    const plain = running(['push', 'pull', 'legs'], ['legs', 'push'], true)
    const was = routineSnapshot(plain, 'pull')
    deleteRoutine(plain, 'pull', day(1))
    finish(plain, 'legs', 2)
    restoreRoutine(plain, was)
    for (const [i, id] of queueRemaining(plain, day(2)).entries()) finish(plain, id, 3 + i)
    expect(queueRemaining(plain, day(9))).toHaveLength(3)
  })

  it('the only routine of the running part deleted: what was trained ahead is remembered', () => {
    const S = running(['push', 'rest', 'pull', 'rest', 'legs', 'rest'], ['legs'], true)
    deleteRoutine(S, 'push', day(1))
    expect([queueOf(S).ids, trainedAhead(S)]).toEqual([['pull'], ['legs']])
    finish(S, 'pull', 1)
    expect([S.queue.ids, S.queue.startsOn]).toEqual([['pull'], day(3)])
  })

  // Left over from #524: the running part is remembered by its place in the loop, which the delete moved.
  describe('a routine before the running part', () => {
    const train = (S, id, d) => {
      const w = { id: 'w-' + d, d, start: S.queue.since + 1, name: id, routineIds: [id], entries: [] }
      S.workouts.push(w)
      return refillAfter(S, w, d, w.start + 1)
    }
    it.each([
      ['once', ['push', 'rest', 'pull', 'rest', 'legs', 'rest'], 2],
      ['twice', ['push', 'rest', 'push', 'rest', 'pull', 'rest', 'legs', 'rest'], 4],
    ])('the loop goes on after the part that runs now: %s', (_, sequence, at) => {
      const S = loop(sequence, ['pull'], [], at)
      const before = structuredClone(S)
      const snap = routineSnapshot(S, 'push')
      deleteRoutine(S, 'push', '2026-12-02')
      expect(queueOf(S)).toMatchObject({ ids: ['pull'], startsOn: '2026-12-01' })
      const undone = structuredClone(S)
      expect(train(S, 'pull', '2026-12-02')).toBe(true)
      expect(queueOf(S)).toMatchObject({ ids: ['legs'], startsOn: '2026-12-04' })
      restoreRoutine(undone, snap)
      expect(undone).toEqual(before)
      expect(train(undone, 'pull', '2026-12-02')).toBe(true)
      expect(queueOf(undone).ids).toEqual(['legs'])
    })

    it('Undo keeps the start of a loop that is not running', () => {
      const S = { ...loop(['push', 'rest', 'pull'], [], [], 0), queue: null }
      const before = structuredClone(S)
      const snap = routineSnapshot(S, 'push')
      deleteRoutine(S, 'push', '2026-12-02')
      restoreRoutine(S, snap)
      expect(S).toEqual(before)
    })

    it('Undo after the loop went on keeps the part it is at', () => {
      const S = loop(['push', 'rest', 'pull', 'rest', 'legs', 'rest'], ['pull'], [], 2)
      const snap = routineSnapshot(S, 'push')
      deleteRoutine(S, 'push', '2026-12-02')
      train(S, 'pull', '2026-12-02')
      restoreRoutine(S, snap)
      expect(train(S, 'legs', '2026-12-04')).toBe(true)
      expect(queueOf(S).ids).toEqual(['push'])
    })

    it('and in the running part as well', () => {
      const S = loop(['push', 'rest', 'push', 'pull', 'rest', 'legs'], ['push', 'pull'], [], 2)
      const before = structuredClone(S)
      const snap = routineSnapshot(S, 'push')
      deleteRoutine(S, 'push', '2026-12-02')
      const undone = structuredClone(S)
      restoreRoutine(undone, snap)
      expect(undone).toEqual(before)
      expect(train(S, 'pull', '2026-12-02')).toBe(true)
      expect(queueOf(S).ids).toEqual(['legs'])
    })
  })
})
