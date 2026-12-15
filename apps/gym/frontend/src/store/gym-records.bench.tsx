// @vitest-environment happy-dom
/* Times the gym records' everyday paths over a large history (600 workouts, one a day), from the
   store down to a stubbed fetch, so the same file runs on any commit whatever is in between:

     BENCH_OUT=/tmp/x.json pnpm bench:records

   Sync: a first pull, a pull with nothing new, a push of one edited workout. Screens: the first
   render of History, Stats and Plan, and an edit until the screen shows it. Medians, in ms. Results
   and how to read them: root docs/perf/gym-query.md. */
import { writeFileSync } from 'node:fs'
import { env } from 'node:process'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { DEF, useStore } from './useStore.ts'
import { splitProfile } from '../lib/profile-records.ts'
import type { Change, SyncedRecord } from '../lib/record-sync.ts'
import { addDays, instantAt, today } from '../lib/time.ts'
import type { State } from '../types/model.ts'
import History from '../views/History.tsx'
import Plan from '../views/Plan.tsx'
import Stats from '../views/Stats.tsx'

const RUNS = 25
const WARMUP = 3
const DAYS = 600
const EXERCISES = ['0025', '0047', '0426', '0334', '0241', '0043', '0085', '0739']

function profile(): State {
  const workouts = Array.from({ length: DAYS }, (_, i) => {
    const d = addDays(today(), i - DAYS)
    return {
      id: 'w' + i,
      d,
      start: instantAt(d, '18:00'),
      end: instantAt(d, '19:00'),
      name: 'Day ' + (i % 3),
      prs: [],
      entries: EXERCISES.slice(i % 3, (i % 3) + 5).map(id => ({
        id,
        target: { id, sets: 4, reps: 8, weight: 60 },
        sets: Array.from({ length: 4 }, () => ({ w: 60 + (i % 20), r: 8, done: true }))
      }))
    }
  })
  return {
    ...structuredClone(DEF),
    workouts,
    routines: Array.from({ length: 12 }, (_, i) => ({
      id: 'r' + i,
      name: 'Routine ' + i,
      emoji: 'barbell',
      ex: EXERCISES.map(id => ({ id, sets: 3, reps: 10, weight: 40 }))
    })),
    bodyweight: workouts.filter((_, i) => i % 2).map(w => ({ id: 'b' + w.id, d: w.d, t: w.start, w: 80 }))
  }
}

// The server, over tRPC or REST, whichever the app asks.
let seq = 0
const records = new Map<string, SyncedRecord>()
const put = (r: Pick<SyncedRecord, 'kind' | 'id' | 'data'> & Partial<SyncedRecord>) =>
  records.set(r.kind + ':' + r.id, { version: 1, ord: null, deleted: false, ...r, seq: ++seq })
function pull(since: number) {
  const left = [...records.values()].filter(r => r.seq > since).sort((a, b) => a.seq - b.seq)
  const page = left.slice(0, 1000)
  return { now: Date.now(), records: page, cursor: page.at(-1)?.seq ?? seq, more: left.length > page.length }
}
function push(changes: Change[]) {
  const results = changes.map(c => {
    const version = (records.get(c.kind + ':' + c.id)?.version ?? 0) + 1
    put({ kind: c.kind, id: c.id, version, ord: c.ord ?? null, deleted: !!c.deleted, data: c.data })
    return { opId: c.opId, status: 'ok', version, seq }
  })
  return { now: Date.now(), results, cursor: seq }
}
function answer(address: string, init?: RequestInit): Response {
  const url = new URL(address, 'http://localhost')
  const trpc = url.pathname.includes('/api/trpc/')
  const body = init?.body ? (JSON.parse(init.body as string) as { changes: Change[] }) : null
  const since = trpc
    ? (JSON.parse(url.searchParams.get('input') ?? '{}') as { since?: number }).since
    : Number(url.searchParams.get('since'))
  const data = body ? push(body.changes) : pull(since ?? 0)
  return new Response(JSON.stringify(trpc ? { result: { data } } : data))
}

const out: Record<string, number> = {}
async function time(
  name: string,
  run: (i: number) => void | Promise<void>,
  before: (i: number) => void | Promise<void> = () => {}
) {
  const took: number[] = []
  for (let i = 0; i < RUNS + WARMUP; i++) {
    await before(i)
    const at = performance.now()
    await run(i)
    if (i >= WARMUP) took.push(performance.now() - at)
  }
  out[name] = Math.round((took.sort((a, b) => a - b)[RUNS >> 1] ?? 0) * 100) / 100
}
const editLast = (note: string) =>
  useStore.getState().update(s => {
    const w = s.workouts.at(-1)
    if (w) w.note = note
  })
const signIn = (S: State) =>
  useStore.setState({ S, user: { id: 'u' }, ready: true, config: { records: true } } as never)

it('times the gym records', { timeout: 600_000 }, async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => Promise.resolve(answer(url, init)))
  for (const r of splitProfile(profile())) put(r)

  await time(
    'sync: first pull (all records)',
    () => useStore.getState().pullState(),
    () => {
      localStorage.clear()
      signIn(structuredClone(DEF))
    }
  )
  expect(useStore.getState().S.workouts).toHaveLength(DAYS)
  await time('sync: pull with nothing new', () => useStore.getState().pullState())
  await time(
    'sync: push one edited workout',
    () => useStore.getState().pushState(),
    i => editLast('n' + i)
  )
  expect(useStore.getState().sync.status).toBe('ok')

  // The screens next, with no sync in the way.
  useStore.setState({ user: null })
  await time('store: edit a workout', i => editLast('m' + i))
  for (const [name, View] of Object.entries({ History, Stats, Plan })) {
    let root: Root | null = null
    const clear = () => act(() => root?.unmount())
    await time(
      `${name}: first render`,
      () =>
        act(() =>
          root?.render(
            <MemoryRouter>
              <View />
            </MemoryRouter>
          )
        ),
      () => {
        clear()
        root = createRoot(document.createElement('div'))
      }
    )
    await time(`${name}: edit a workout, drawn`, i =>
      act(async () => {
        editLast(name + i)
        // Query tells its screens on the next turn of the loop.
        await new Promise(r => setTimeout(r, 0))
      })
    )
    clear()
  }
  // TRIAL (#102): the same sync work on DB's own outbox (lib/record-sync.db.ts), not in the app.
  if (env.VITE_DATA_LAYER === 'db') await timeDbSync()
  if (env.BENCH_OUT) writeFileSync(env.BENCH_OUT, JSON.stringify(out, null, 2) + '\n')
  else console.table(out)
})

async function timeDbSync() {
  const { DbSync } = await import('../lib/record-sync.db.ts')
  const open = () => new DbSync({ key: 'db_records' })
  records.clear()
  seq = 0
  for (const r of splitProfile(profile())) put(r)
  let d = open()
  await d.ready()
  const note = (text: string) =>
    d.edit(S => {
      ;(S.workouts as { note?: string }[]).at(-1)!.note = text
    })
  await time(
    'db sync: first pull (all records)',
    () => d.pull(),
    async () => {
      d.dispose()
      localStorage.clear()
      d = open()
      await d.ready()
    }
  )
  await time('db sync: pull with nothing new', () => d.pull())
  await time('db sync: edit and push one workout', async i => void (await note('n' + i)))
  let sent: Promise<unknown> = Promise.resolve()
  await time(
    'db sync: the edit alone',
    i => void (sent = note('m' + i)),
    () => sent as Promise<void>
  )
  await sent
  const one = (text: string) => {
    const tx = d.outbox.createOfflineTransaction({ mutationFnName: 'push', metadata: { at: Date.now() } })
    return tx.mutate(() => {
      d.records.update('workout:w599', r => void ((r.data as { note?: string }).note = text))
    })
  }
  await time(
    'db sync: the edit alone, by record',
    i => void (sent = one('o' + i).when('settled')),
    () => sent as Promise<void>
  )
  await sent
  d.dispose()
}
