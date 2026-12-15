// @vitest-environment happy-dom
/* Times the gym records' everyday paths over a large history (600 workouts, about two years), from
   the store down to a stubbed fetch, so the same file runs on any commit whatever is in between:

     BENCH_OUT=/tmp/x.json pnpm exec vitest run --config bench/vitest.config.js

   Sync: a first pull, a one-set push, a pull with nothing new. Screens: first render of History,
   Stats and Plan, and an edit until the screen shows it. Medians of RUNS, in ms. Results and how
   to read them: root docs/perf/gym-query.md. */
import { writeFileSync } from 'node:fs'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { DEF, useStore } from '../src/store/useStore.ts'
import { splitProfile } from '../src/lib/profile-records.ts'
import History from '../src/views/History.tsx'
import Plan from '../src/views/Plan.tsx'
import Stats from '../src/views/Stats.tsx'

const RUNS = 25
const clone = v => structuredClone(v)
const ids = ['0025', '0047', '0426', '0334', '0241', '0043', '0085', '0739']
function profile() {
  const t0 = Date.now() - 600 * 864e5
  const workouts = Array.from({ length: 600 }, (_, i) => {
    const start = t0 + i * 864e5
    return {
      id: 'w' + i, d: new Date(start).toISOString().slice(0, 10), start, end: start + 36e5, name: 'Day ' + (i % 3), prs: [],
      entries: ids.slice(i % 3, (i % 3) + 5).map(id => ({
        id, target: { id, sets: 4, reps: 8, weight: 60 },
        sets: Array.from({ length: 4 }, () => ({ w: 60 + (i % 20), r: 8, done: true }))
      }))
    }
  })
  return {
    ...clone(DEF), workouts,
    routines: Array.from({ length: 12 }, (_, i) => ({ id: 'r' + i, name: 'Routine ' + i, emoji: 'barbell', ex: ids.map(id => ({ id, sets: 3, reps: 10, weight: 40 })) })),
    bodyweight: workouts.filter((_, i) => i % 2).map(w => ({ id: 'b' + w.id, d: w.d, t: w.start, w: 80 }))
  }
}

let seq = 0
const records = new Map()
const put = r => records.set(r.kind + ':' + r.id, { version: 1, ord: null, deleted: false, ...r, seq: ++seq })
function answer(url, init) {
  const u = new URL(url, 'http://localhost')
  const trpc = u.pathname.includes('/api/trpc/')
  const batch = u.searchParams.has('batch')
  const body = init?.body ? JSON.parse(init.body) : null
  const input = trpc ? (body ?? JSON.parse(u.searchParams.get('input') || '{}')) : null
  const arg = batch ? input?.['0'] : input
  let data
  if (init?.method === 'POST') {
    const changes = trpc ? arg.changes : body.changes
    data = { now: Date.now(), cursor: seq, results: changes.map(c => {
      const version = (records.get(c.kind + ':' + c.id)?.version || 0) + 1
      put({ kind: c.kind, id: c.id, version, ord: c.ord ?? null, deleted: !!c.deleted, data: c.data })
      return { opId: c.opId, status: 'ok', version, seq }
    }) }
    data.cursor = seq
  } else {
    const since = Number(trpc ? arg?.since : u.searchParams.get('since')) || 0
    const page = [...records.values()].filter(r => r.seq > since).sort((a, b) => a.seq - b.seq)
    const some = page.slice(0, 1000)
    data = { now: Date.now(), records: some, cursor: some.at(-1)?.seq ?? seq, more: page.length > some.length }
  }
  const out = trpc ? { result: { data } } : data
  return new Response(JSON.stringify(batch ? [out] : out), { status: 200, headers: { 'content-type': 'application/json' } })
}

const out = {}
const median = l => [...l].sort((a, b) => a - b)[l.length >> 1]
async function time(name, run, before = async () => {}) {
  const t = []
  for (let i = 0; i < RUNS + 3; i++) {
    await before(i)
    const at = performance.now()
    await run(i)
    if (i >= 3) t.push(performance.now() - at) // three to warm up
  }
  out[name] = Math.round(median(t) * 100) / 100
}

it('times the gym records', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal('fetch', async (url, init) => answer(String(url), init))
  const S = profile()
  for (const r of splitProfile(clone(S))) put(r)
  const signedIn = state => useStore.setState({ S: state, user: { id: 'u' }, ready: true, config: { records: true } })

  await time('sync: first pull (all records)', () => useStore.getState().pullState(), async () => {
    localStorage.clear()
    signedIn(clone(DEF))
  })
  expect(useStore.getState().S.workouts).toHaveLength(600)
  await time('sync: pull with nothing new', () => useStore.getState().pullState())
  await time('sync: push one edited workout', () => useStore.getState().pushState(), async i =>
    useStore.getState().update(s => { s.workouts.at(-1).note = 'n' + i }))
  expect(useStore.getState().sync.status).toBe('ok')

  // From here on the screens, with no sync in the way.
  useStore.setState({ user: null })
  await time('store: edit a workout', i => useStore.getState().update(s => { s.workouts.at(-1).note = 'm' + i }))
  const settle = () => new Promise(r => setTimeout(r, 0))
  for (const [name, View] of Object.entries({ History, Stats, Plan })) {
    let root, host
    const mount = () => {
      host = document.createElement('div')
      root = createRoot(host)
    }
    const draw = () => act(() => root.render(<MemoryRouter><View /></MemoryRouter>))
    await time(`${name}: first render`, draw, async () => {
      if (root) await act(async () => { root.unmount() })
      mount()
    })
    await time(`${name}: edit a workout, drawn`, i => act(async () => {
      useStore.getState().update(s => { s.workouts.at(-1).note = name + i })
      await settle()
    }))
    await act(async () => { root.unmount() })
  }
  if (process.env.BENCH_OUT) writeFileSync(process.env.BENCH_OUT, JSON.stringify(out, null, 2) + '\n')
  console.table(out)
}, 600000)
