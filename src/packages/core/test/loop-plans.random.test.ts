// A loop lived with at random (#586): days set by hand, workouts, changes, a routine deleted and put back, on two devices of
// which one may be an app from before. Whatever the order: no plan goes by itself, one that is not done comes up on its day,
// one that is done doesn't come back, and the loop always has something next. The seed is fixed, so a failure can be played
// again: its message has the seed and the steps.
import { isDeepStrictEqual } from 'node:util'
import { expect, it } from 'vitest'
import { planDay } from '../day-plans.ts'
import { effectiveRoutineIds } from '../history.ts'
import { pinState, queueRemaining } from '../queue.ts'
import {
  isSimpleSequence,
  placeOfPass,
  refillAfter,
  refillIfComplete,
  restartOnRedo,
  saveRotation,
  segmentAt,
  settlePlace,
  sequenceOf,
  startPass
} from '../rotation.ts'
import { deleteRoutine, restoreRoutine, routineSnapshot } from '../routines.ts'
import { addDays } from '../time.ts'
import type { State, Workout } from '../model.ts'

const RUNS = 1500
const LOOPS = ['a b rest c d rest', 'rest a b rest c d rest', 'a b c b d', 'a b rest a c rest', 'a b c d', 'a rest b']
const IDS = ['a', 'b', 'c', 'd']
const day = (i: number) => addDays('2026-09-07', i)

function dice(from: number) {
  let seed = from
  return (n: number): number => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) % n
  }
}

/** A device: its copy, and when it last wrote each setting and each note of a plan. */
interface Device {
  s: State
  wrote: Record<string, number>
  old: boolean
}
const FIELDS = ['rotation', 'queue', 'dayPlan'] as const

function life(seed: number): void {
  const roll = dice(seed)
  const pick = <T>(list: readonly T[]): T => list[roll(list.length)] as T
  const loop = pick(LOOPS)
  const log = [`seed ${seed}: ${loop}`]
  const first = {
    routines: IDS.map(id => ({ id, name: id.toUpperCase(), ex: [] })),
    workouts: [],
    week: {},
    dayPlan: {},
    scheduleMode: 'rotation',
    rotation: { id: 'r1', sequence: loop.split(' '), label: '' }
  } as unknown as State
  let today = 0
  let now = Date.parse(day(0) + 'T06:00:00')
  startPass(first, day(0), now)
  const devices: Device[] = [false, roll(3) === 0].map(old => ({ s: structuredClone(first), wrote: {}, old }))
  // The days set with a note and not trained for since, as anybody would count them.
  const owed = new Map<string, string>()
  const did = new Map<string, string>()
  /** The two devices said different things of its days without having heard of each other: which are done can go either way. */
  const unsure = new Set<string>()
  const forget = (id: string) => {
    unsure.add(id)
    for (const m of [owed, did]) for (const [iso, x] of m) if (x === id) m.delete(iso)
  }
  const hold = (ok: boolean, what: string, s: State) => {
    if (ok) return
    const { queue, rotation, dayPlan, planSince } = s
    throw new Error(`${what}\n${log.join('\n')}\n${JSON.stringify({ queue, rotation, dayPlan, planSince })}`)
  }

  /** Does something on a device, and notes which settings it wrote. */
  const act = (d: Device, what: string, change: (s: State) => void) => {
    now += 60_000
    log.push(`day ${today}, device ${devices.indexOf(d)}: ${what}`)
    const was = structuredClone(d.s)
    change(d.s)
    for (const f of FIELDS) if (JSON.stringify(was[f]) !== JSON.stringify(d.s[f])) d.wrote[f] = now
    for (const key of Object.keys({ ...was.planSince, ...d.s.planSince }))
      if (was.planSince?.[key] !== d.s.planSince?.[key]) d.wrote[key] = now
  }
  /** Workouts and notes by themselves, a setting by its later edit, as the sync does. */
  const sync = () => {
    now += 60_000
    log.push('sync')
    const [a, b] = devices as [Device, Device]
    const workouts = [...new Map([...a.s.workouts, ...b.s.workouts].map(w => [w.id, w])).values()]
    const last = (key: string) => ((a.wrote[key] ?? 0) >= (b.wrote[key] ?? 0) ? a.s : b.s)
    const keys = Object.keys({ ...a.s.planSince, ...b.s.planSince })
    const notes = keys.flatMap(key => {
      const since = last(key).planSince?.[key]
      return since == null ? [] : [[key, since] as const]
    })
    const planSince = Object.fromEntries(notes)
    const both: State = {
      ...a.s,
      workouts,
      planSince,
      rotation: last('rotation').rotation,
      queue: last('queue').queue,
      dayPlan: last('dayPlan').dayPlan
    }
    // The days set by hand are one setting: where the other device's edit won, one of these is gone, but never too many.
    for (const m of [owed, did]) for (const [iso, id] of m) if (both.dayPlan?.[iso] !== id) forget(id)
    refillIfComplete(both, day(today), now)
    for (const d of devices) Object.assign(d, { s: structuredClone(both), wrote: {} })
  }

  const train = (d: Device) => {
    const next = effectiveRoutineIds(d.s, day(today), day(today))[0]
    const id = next && roll(3) ? next : pick(IDS)
    if (!d.s.routines.some(r => r.id === id)) return
    const plans = { ...d.s.dayPlan }
    act(d, 'trains ' + id, s => {
      const w = {
        id: `w${now}`,
        d: day(today),
        start: now,
        routineIds: [id],
        name: id.toUpperCase(),
        entries: []
      } as unknown as Workout
      s.workouts = [...s.workouts, w]
      restartOnRedo(s, w, day(today))
      refillAfter(s, w, day(today), now + 1)
    })
    // Set for today by the app from before: that is the day it does, if the plan is still there after the sync.
    if (devices.some(x => x.s.dayPlan?.[day(today)] === id) && owed.get(day(today)) !== id) return forget(id)
    hold(isDeepStrictEqual(d.s.dayPlan, plans), 'training took a plan away', d.s)
    const one = [...owed]
      .filter(([iso, x]) => x === id && iso >= day(today) && iso <= day(today + 6))
      .sort(([x], [y]) => (x < y ? -1 : 1))[0]
    if (!one) return
    owed.delete(one[0])
    did.set(...one)
  }
  const plan = (d: Device) => {
    const [iso, v] = [day(today + 1 + roll(6)), pick([...IDS, 'rest'])]
    act(d, `sets ${iso} to ${v}`, s => {
      if (d.old) s.dayPlan = { ...s.dayPlan, [iso]: v }
      else planDay(s, iso, v, day(today))
    })
    // The other device may still have it planned the old way, or have trained it already.
    const was = owed.get(iso) ?? did.get(iso)
    owed.delete(iso)
    did.delete(iso)
    const apart = (x: Device) => x.s.dayPlan?.[iso] === was || x.s.workouts.length !== d.s.workouts.length
    if (was && devices.some(x => x !== d && apart(x))) forget(was)
    // Trained today on the other device, which this one has not heard of: it does one of the days, and which is open.
    const other = devices.find(x => x !== d)?.s.workouts ?? []
    const unheard = other.some(
      w => w.d === day(today) && w.name === v.toUpperCase() && !d.s.workouts.some(x => x.id === w.id)
    )
    if (unheard) forget(v)
    if (!d.old && v !== 'rest' && sequenceOf(d.s).includes(v) && !unsure.has(v)) owed.set(iso, v)
  }
  const edit = (d: Device) => {
    const cur = isSimpleSequence(sequenceOf(d.s)) ? (d.s.queue?.ids ?? []) : sequenceOf(d.s)
    const [i, j] = [roll(cur.length), roll(cur.length + 1)]
    const without = cur.filter((_, k) => k !== i)
    const seq = pick([
      without,
      [...cur.slice(0, j), 'rest', ...cur.slice(j)],
      [...without.slice(0, j), cur[i] as string, ...without.slice(j)]
    ])
    if (!seq.some(x => x !== 'rest')) return
    act(d, 'changes the loop to ' + seq.join(' '), s => saveRotation(s, seq, '', day(today), now))
    for (const [iso, id] of owed) if (!seq.includes(id)) owed.delete(iso)
  }
  const removeAndUndo = (d: Device) => {
    const id = pick(IDS)
    const before = structuredClone(d.s)
    act(d, `deletes ${id}, and takes it back`, s => {
      const snap = routineSnapshot(s, id)
      deleteRoutine(s, id, day(today))
      restoreRoutine(s, snap)
    })
    for (const s of [before, d.s]) settlePlace(s) // which any change of the loop does
    hold(isDeepStrictEqual(d.s, before), 'an Undo leaves something behind', d.s)
  }
  const check = ({ s, old }: Device, synced: boolean) => {
    const seq = sequenceOf(s)
    if (!isSimpleSequence(seq))
      hold(
        isDeepStrictEqual(s.queue?.ids, segmentAt(seq, placeOfPass(s))?.ids),
        'the pass is not its part of the loop',
        s
      )
    hold(queueRemaining(s, day(today + 30)).length > 0, 'nothing is next', s)
    if (!synced || old) return
    for (const [iso, id] of owed)
      if (iso > day(today)) hold(effectiveRoutineIds(s, iso, iso).includes(id), `the plan of ${iso} is lost`, s)
    for (const [iso, id] of did)
      if (iso > day(today) && s.dayPlan?.[iso] === id && seq.includes(id))
        hold(pinState(s, id, day(today), iso) === 'done', `the plan of ${iso} is done and comes back`, s)
  }

  for (let k = 4 + roll(12); k > 0; k--) {
    const d = pick(devices)
    const dice = roll(12)
    if (dice < 3) {
      today += 1 + roll(2)
      now = Date.parse(day(today) + 'T06:00:00')
    } else if (dice < 6) train(d)
    else if (dice < 8) plan(d)
    else {
      sync()
      if (dice === 9) {
        edit(d) // the other one hears of it: a part of the older loop finished meanwhile is another matter
        sync()
      }
      if (dice === 10) removeAndUndo(d)
      if (dice === 11 && !d.old) delete d.s.queue?.from // a profile from before
      check(d, true)
    }
    check(d, false)
  }
  sync()
  for (const d of devices) check(d, true)
}

it(`holds over ${RUNS} lives of a loop`, () => {
  expect(() => {
    for (let seed = 1; seed <= RUNS; seed++) life(seed)
  }).not.toThrow()
})
