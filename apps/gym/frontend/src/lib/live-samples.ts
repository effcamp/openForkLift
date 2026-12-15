// The moments Settings > Workout > Live widget previews: a strength set, its rest, the rest before
// a new exercise, a timed hold, cardio, a carry, a band exercise, a superset and the end. Each is a
// small workout of real catalogue exercises run through the very payload the Lock Screen gets
// (lib/live-activity.ts buildLiveActivity), so names, units and the profile's own choices come out
// the way they will on the phone. "Your workout" leads when one is running.
import { t, tn } from './i18n.ts'
import { buildLiveActivity, LIVE_BUDGET } from './live-activity.ts'
import { glanceOf, detailsFor } from './live-glance.ts'
import { recordHintsOn } from './set-records.ts'
import { starterBands, bandsOf } from './bands.ts'
import type { LiveHold, LiveActivity } from './live-activity.ts'
import type { Glance } from './live-glance.ts'
import type { RestTimer, WorkTimer } from '../store/useUI.ts'
import type { Entry, SetRow, State, Workout } from '../types/model.ts'

const MIN = 60e3

// The words as literal t() calls, so scripts/check-source-strings.mjs sees each of them.
export const SAMPLE_IDS = ['strength', 'rest', 'switch', 'hold', 'cardio', 'carry', 'band', 'superset', 'done']
export const sampleLabel = (id: string): string =>
  (
    ({
      live: t('Your workout'),
      strength: t('Strength set'),
      rest: t('Resting'),
      switch: t('Next exercise'),
      hold: t('Timed hold'),
      cardio: t('Cardio'),
      carry: t('Carry'),
      band: t('Band'),
      superset: t('Superset'),
      done: t('All done')
    }) as Record<string, string | undefined>
  )[id] || id

// How long each sample's clock runs (a rest, a hold) before the preview starts it again: a
// countdown that ran out turned "Resting" into the strength set it rests before, so after a
// minute on the page the two moments looked the same (owner, TestFlight 67).
export const SAMPLE_CLOCK: Record<string, number | undefined> = { rest: 75, switch: 100, hold: 32 }
/** The clock's start for the preview at `now`, from `base` (when it opened): it loops before 0. */
export function sampleBase(id: string, base: number, now: number) {
  const run = SAMPLE_CLOCK[id]
  if (!run || !(now > base)) return base
  const lap = (run - 2) * 1000
  return base + Math.floor((now - base) / lap) * lap
}

const done = (x: SetRow, at: number, hr?: number) => ({
  ...x,
  done: true,
  at,
  ...(hr ? { hr: { avg: hr, max: hr + 12 } } : {})
})

/** A sample's workout: its entries, the one in front, and the clocks it runs. */
interface Sample {
  entries: Entry[]
  cur: number
  timer?: RestTimer
  hold?: LiveHold
  hr?: number
  band?: boolean
}

function workout(id: string, now: number): Sample {
  const start = now - 26 * MIN
  const bench = (n: number): Entry => ({
    id: '0025',
    target: { mode: 'reps', reps: 8, weight: 80 },
    sets: [
      done({ w: 60, r: 8, phase: 'warmup' }, now - 14 * MIN),
      ...Array.from({ length: 4 }, (_, i) =>
        i < n ? done({ w: 80, r: 8, rir: 2 }, now - (10 - i * 3) * MIN, 126 + i * 4) : { w: 80, r: 8 }
      )
    ]
  })
  const row: Entry = {
    id: '0027',
    target: { mode: 'reps', reps: 10, weight: 60 },
    sets: [
      { w: 60, r: 10 },
      { w: 60, r: 10 },
      { w: 60, r: 10 }
    ]
  }
  const w = workoutOf(id, now, bench, row)
  // Every sample has an exercise after its own (so Next exercise shows when it is on) and a note
  // on each exercise (so the Notes detail shows when it is picked).
  if (w.entries.length === 1) w.entries.push(row)
  w.entries = w.entries.map(e => ({ ...e, note: t('Your note for this exercise') }))
  return w
}

function workoutOf(id: string, now: number, bench: (n: number) => Entry, row: Entry): Sample {
  switch (id) {
    case 'strength':
      return { entries: [bench(2), row], cur: 0 }
    case 'rest':
      return { entries: [bench(2), row], cur: 0, timer: { endsAt: now + 75e3, left: 75, total: 120 } }
    case 'switch':
      return { entries: [bench(4), row], cur: 1, timer: { endsAt: now + 100e3, left: 100, total: 150 } }
    case 'hold':
      return {
        entries: [
          {
            id: '0463',
            target: { mode: 'time', sec: 45, bodyweight: true },
            sets: [done({ sec: 45 }, now - 3 * MIN, 118), { sec: 45 }, { sec: 45 }]
          }
        ],
        // A sample's hold has no label: the preview's set card names the exercise.
        cur: 0,
        hold: { work: { endsAt: now + 32e3, left: 32, total: 45 } as WorkTimer }
      }
    case 'cardio':
      return {
        entries: [
          { id: '2259', target: { mode: 'cardio', min: 20, speed: 8 }, sets: [{ min: 20, speed: 8, incline: 2 }] }
        ],
        cur: 0,
        hr: 142
      }
    case 'carry':
      return {
        entries: [
          {
            id: '2133',
            target: { mode: 'distance', m: 40, weight: 24 },
            sets: [done({ m: 40, w: 24 }, now - 2 * MIN, 131), { m: 40, w: 24 }, { m: 40, w: 24 }]
          }
        ],
        cur: 0
      }
    case 'band':
      return {
        entries: [
          {
            id: '1503',
            target: { mode: 'reps', reps: 15 },
            sets: [
              done({ r: 15, bands: ['b-red'] }, now - 2 * MIN, 112),
              { r: 15, bands: ['b-red'] },
              { r: 15, bands: ['b-red'] }
            ]
          }
        ],
        cur: 0,
        band: true
      }
    case 'superset':
      return {
        entries: [
          { ...bench(1), sg: 'a', sets: bench(1).sets.slice(1) },
          {
            id: '0652',
            sg: 'a',
            target: { mode: 'reps', reps: 8, bodyweight: true },
            sets: [done({ w: 0, r: 8 }, now - 6 * MIN, 134), { w: 0, r: 8 }, { w: 0, r: 8 }, { w: 0, r: 8 }]
          }
        ],
        cur: 0
      }
    case 'done':
      return {
        entries: [{ ...bench(4) }, { ...row, sets: row.sets.map((x, i) => done(x, now - (6 - i) * MIN)) }],
        cur: 1
      }
    default:
      return { entries: [bench(2), row], cur: 0 }
  }
}

/**
 * The activity (`{ attributes, state }`) for sample `id` on this profile, or for the workout running
 * (`live`). `opts.glance` a setting to preview instead of the stored one (Customise draws its draft).
 */
export function sampleLive(
  S: State,
  id: string,
  {
    glance = null,
    timer = null,
    hold = null,
    now = Date.now()
  }: { glance?: Glance | null; timer?: RestTimer | null; hold?: LiveHold | null; now?: number } = {}
): LiveActivity | null {
  const base = glance ? { ...S, liveWidget: glance } : S
  if (id === 'live' && S?.active && !S.active.editingWorkoutId) {
    return buildLiveActivity(base, timer, hold || {}, { now })
  }
  const w = workout(id, now)
  const PS: State = {
    ...base,
    bands: bandsOf(S).length ? S.bands : starterBands(),
    // A preview, not a saved session: no day of its own.
    active: { id: 'preview', name: t('Push day'), start: now - 26 * MIN, cur: w.cur, entries: w.entries } as Workout
  }
  // A band sample needs a band the profile knows: the first of its own, else the starter red one.
  if (w.band && bandsOf(S).length) {
    const first = bandsOf(S)[0]!.id
    PS.active!.entries = PS.active!.entries.map(e => ({ ...e, sets: e.sets.map(x => ({ ...x, bands: [first] })) }))
  }
  const live = buildLiveActivity(PS, w.timer || null, w.hold || {}, { now, live: w.hr ? { bpm: w.hr } : null })
  // A record hint needs a history to be close to: a profile without one on this exercise (a new
  // one, most of all) had "Record hints" on and no line to show for it, here and in "Try it". The
  // sample then carries the line the switch describes, where the real payload would carry one.
  const cur = live?.state?.cur
  const kind = cur?.kd || 'lift'
  if (
    cur &&
    (kind === 'lift' || kind === 'band') &&
    !cur.tv?.pr &&
    recordHintsOn(base) &&
    detailsFor(glanceOf(base), kind).includes('record')
  ) {
    const before = cur.tv
    cur.tv = {
      ...(cur.tv || {}),
      pr: tn('{0} more rep for a record at this weight', '{0} more reps for a record at this weight', 2)
    }
    // Never past ActivityKit's room (a superset with everything on is nearly there already).
    if (new TextEncoder().encode(JSON.stringify(live)).length > LIVE_BUDGET) {
      if (before) cur.tv = before
      else delete cur.tv
    }
  }
  return live
}

/** The samples to offer: the running workout first when there is one. */
export function sampleIds(S: Partial<State> | null | undefined) {
  return S?.active && !S.active.editingWorkoutId && !S.active.backfill ? ['live', ...SAMPLE_IDS] : SAMPLE_IDS
}
