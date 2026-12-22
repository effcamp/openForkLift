// The profile the release check (release-start.mjs) puts on a server and reads back after an update.
//
// `fillProfile` runs as it was in the last release, against that release's images; `checkProfile` as it is
// now, against the new ones. So a changed API call is changed here once and both still fit. Between the
// two goes what `fillProfile` returns: when that changes, `checkProfile` has to take the old one for a release.
// src/services/api/test/release-profile.test.js runs both on every pull request.
//
// No packages: the last release's copy runs from a bare checkout.
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { CONTRACT } from '../src/packages/contract/breaking.ts'

const DAY = '2026-12-14'
const OWNER = { name: 'Release check', password: 'made up for the release check' }

/** Calls the API at `base`. The records and the food tables are migrated after the server starts to
 *  answer, so a 503 is asked again, for a minute. */
async function ask(base, path, { token, body } = {}) {
  const init = {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body && JSON.stringify(body),
  }
  for (const end = Date.now() + 60_000; ;) {
    const res = await fetch(base + path, init)
    const text = await res.text()
    if (res.status === 503 && Date.now() < end) { await sleep(250); continue }
    assert.equal(res.status, 200, `${path.split('?')[0]} answered ${res.status}: ${text.slice(0, 500)}`)
    return JSON.parse(text)
  }
}

const query = async (base, token, name, input = {}) =>
  (await ask(base, `/api/trpc/${name}?contract=${CONTRACT}&input=${encodeURIComponent(JSON.stringify(input))}`, { token })).result.data
const mutate = async (base, token, name, body) =>
  (await ask(base, `/api/trpc/${name}?contract=${CONTRACT}`, { token, body })).result.data

/** Signs up on an empty server as the phone app does, and logs a workout and a meal. */
export async function fillProfile(base) {
  const { token } = await ask(base, '/api/register/device', { body: OWNER })
  const at = Date.now()
  const workout = { id: 'release-check', d: DAY, name: 'Release check', start: at - 60_000, end: at, entries: [{ id: '0025', sets: [{ w: 100, r: 5, done: true }] }] }
  const { results } = await mutate(base, token, 'sync.push', { changes: [
    { opId: 'release-check-1', kind: 'setting', id: 'unit', baseVersion: 0, at, data: 'kg' },
    { opId: 'release-check-2', kind: 'workout', id: workout.id, baseVersion: 0, at, ord: 0, data: workout },
  ] })
  assert.deepEqual(results.map(r => r.status), ['ok', 'ok'], 'the workout was not saved')
  const meal = 'Release check porridge'
  await mutate(base, token, 'food.diary.add', { date: DAY, mealSlot: 'breakfast', amount: 1, unit: 'serving', sourceKind: 'custom', custom: { name: meal, nutrients: { energy: 350 } } })
  await catalogueLoaded(base, token)
  return { token, name: OWNER.name, day: DAY, workout: workout.id, meal }
}

/** Reads back what `fillProfile` left, still signed in. */
export async function checkProfile(base, left) {
  assert.equal((await query(base, left.token, 'auth.me')).user.name, left.name)
  const { records } = await query(base, left.token, 'sync.pull', { since: 0 })
  const workout = records.find(r => r.kind === 'workout' && r.id === left.workout && !r.deleted)
  assert.equal(workout?.data.entries[0].sets[0].w, 100, 'the workout is gone')
  const day = await query(base, left.token, 'food.diary.day', { date: left.day })
  assert.ok(JSON.stringify(day).includes(left.meal), 'the meal is gone')
  await catalogueLoaded(base, left.token)
}

/** The shipped foods are loaded in the background after a start. */
async function catalogueLoaded(base, token) {
  for (const end = Date.now() + 60_000; ;) {
    const { items } = await query(base, token, 'food.foods.search', { q: 'banana' })
    if (items.length) return
    assert.ok(Date.now() < end, 'the food catalogue stayed empty')
    await sleep(500)
  }
}
