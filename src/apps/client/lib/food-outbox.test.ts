import { describe, expect, it } from 'vitest'
import {
  enqueueAdd,
  enqueueDelete,
  enqueueUpdate,
  flush,
  isOffline,
  isPending,
  isRefused,
  sentAgo,
  settle,
  withPending,
  type OutboxItem
} from './food-outbox.ts'
import type { DiaryDay, DiaryEntry, NewEntry } from '@forklift/contract/food/types'

const D = '2026-12-14'
const egg: NewEntry = {
  date: D,
  mealSlot: 'breakfast',
  foodId: 'f-egg',
  amount: 1,
  unit: 'serving',
  sourceKind: 'search'
}
const entry = (id: string, mealSlot = 'breakfast'): DiaryEntry =>
  ({ id, date: D, mealSlot, name: id, amount: 100, unit: 'g' }) as DiaryEntry
const day = (): DiaryDay =>
  ({
    date: D,
    meals: [
      { id: 'breakfast', name: 'Breakfast', entries: [entry('a')] },
      { id: 'lunch', name: 'Lunch', entries: [entry('b', 'lunch')] }
    ]
  }) as unknown as DiaryDay
/** A refusal of ForkLift's own server, as lib/trpc.ts hands it on. */
const said = (status: number, code?: string) =>
  Object.assign(new Error('said'), { status, code, data: { httpStatus: status } })
const three = () => ['k1', 'k2', 'k3'].reduce<OutboxItem[]>((l, k) => enqueueAdd(l, egg, `Egg ${k}`, k), [])
const pendingIn = (list: OutboxItem[]) =>
  withPending(day(), list, D)!.meals.flatMap(m => m.entries.filter(e => isPending(e.id)))

describe('the food outbox', () => {
  it('counts no answer and a briefly missing server as offline, a refusal not', () => {
    expect(isOffline(new TypeError('Failed to fetch'))).toBe(true)
    expect(isOffline({ status: 503 })).toBe(true)
    expect(isOffline({ status: 502 })).toBe(true)
    expect(isOffline({ status: 400 })).toBe(false)
    expect(isOffline({ status: 401 })).toBe(false)
    expect(isOffline({ status: 200, code: 'bad-response' })).toBe(true) // the login page of a Wi-Fi
  })

  it('takes only what the server itself says is wrong as a refusal', () => {
    expect([400, 404, 422].map(s => isRefused(said(s, 'some_code')))).toEqual([true, true, true])
    expect(isRefused(said(400))).toBe(true) // the input schema's, which has no code
    for (const s of [401, 403, 408, 409, 413, 429, 500, 502, 503, 504]) expect(isRefused(said(s, 'x'))).toBe(false)
    expect(isRefused(said(404))).toBe(false) // no such call: another version of the server
    expect(isRefused({ status: 400 })).toBe(false) // a proxy on the way
    expect(isRefused(new TypeError('Failed to fetch'))).toBe(false)
  })

  it('shows a waiting add in its meal, without numbers, and leaves the totals to the server', () => {
    const list = enqueueAdd([], egg, 'Egg', 'k1')
    const shown = withPending(day(), list, D)!
    expect(shown.meals[0]!.entries.map(e => e.name)).toEqual(['a', 'Egg'])
    expect(shown.meals[0]!.entries[1]!.id).toBe('pending:k1')
    expect(shown.meals[0]!.entries[1]!.nutrients).toEqual({})
    expect(withPending(day(), list, '2026-12-15')!.meals[0]!.entries).toHaveLength(1)
  })

  it('changes and deletes a waiting add where it waits, so nothing extra is sent', () => {
    let list = enqueueAdd([], egg, 'Egg', 'k1')
    list = enqueueUpdate(list, { id: 'pending:k1', date: D }, { amount: 2, mealSlot: 'lunch' }, 'k2')
    expect(list).toHaveLength(1)
    const first = list[0]!
    expect(first.op === 'add' && first.body).toMatchObject({ amount: 2, mealSlot: 'lunch' })
    expect(pendingIn(list)[0]!.mealSlot).toBe('lunch')
    list = enqueueDelete(list, { id: 'pending:k1', date: D }, 'k3')
    expect(list).toMatchObject([{ op: 'add', key: 'k1', gone: true }]) // the server may have it
    expect(pendingIn(list)).toEqual([])
  })

  it('sends two waiting changes of an entry as one, the last one counting', () => {
    let list = enqueueUpdate([], entry('a'), { amount: 5, mealSlot: 'lunch' }, 'k1', 1000)
    list = enqueueUpdate(list, entry('b'), { amount: 1 }, 'k2', 2000)
    list = enqueueUpdate(list, entry('a'), { amount: 7 }, 'k3', 3000)
    expect(list).toMatchObject([
      { key: 'k2', id: 'b' },
      { key: 'k3', id: 'a', patch: { amount: 7, mealSlot: 'lunch' }, at: 3000 }
    ])
  })

  it('says how old a change is, never less than nothing', () => {
    const ages = (now: number, at = 1000) =>
      enqueueUpdate([], entry('a'), { amount: 5 }, 'k1', at).map(x => sentAgo(x, now))
    expect(ages(61_000)).toEqual([60_000])
    expect(ages(0)).toEqual([0]) // the clock was put back
    expect(ages(61_000, NaN)).toEqual([0])
  })

  it('shows a waiting change or delete of an entry the server has', () => {
    let list = enqueueUpdate([], entry('a'), { mealSlot: 'lunch', amount: 50 }, 'k1')
    let shown = withPending(day(), list, D)!
    expect(shown.meals[0]!.entries).toEqual([])
    expect(shown.meals[1]!.entries.map(e => [e.id, e.amount])).toEqual([
      ['b', 100],
      ['a', 50]
    ])
    list = enqueueDelete(list, entry('a'), 'k2')
    expect(list.map(x => x.op)).toEqual(['delete'])
    shown = withPending(day(), list, D)!
    expect(shown.meals.flatMap(m => m.entries.map(e => e.id))).toEqual(['b'])
  })

  it('shows a waiting change of a quick entry with its new name and numbers', () => {
    const custom = { name: 'Rolls', nutrients: { energy: 500 }, weightG: 250 }
    const list = enqueueUpdate([], entry('a'), { amount: 1, unit: 'serving', custom }, 'k1')
    const a = withPending(day(), list, D)
      ?.meals.flatMap(m => m.entries)
      .find(e => e.id === 'a')
    expect(a).toMatchObject({ name: 'Rolls', nutrients: { energy: 500 }, equivalentQuantity: 250, equivalentUnit: 'g' })
    expect(a).not.toHaveProperty('custom')
  })

  it('sends in order, and stops where the server cannot be reached, keeping the rest in order', async () => {
    const list = [
      ...enqueueAdd([], egg, 'Egg', 'k1'),
      ...enqueueAdd([], egg, 'Egg 2', 'k2'),
      ...enqueueAdd([], egg, 'Egg 3', 'k3')
    ]
    const seen: string[] = []
    const r = await flush(list, async x => {
      seen.push(x.key)
      if (x.key === 'k2') throw new TypeError('Failed to fetch')
    })
    expect(seen).toEqual(['k1', 'k2'])
    expect(r.sent.map(x => x.key)).toEqual(['k1'])
    expect(r.left.map(x => x.key)).toEqual(['k2', 'k3'])
    expect(r.refused).toEqual([])
  })

  it('drops what the server refuses, and counts a change to an entry it no longer has as done', async () => {
    const list: OutboxItem[] = [
      ...enqueueAdd([], egg, 'Egg', 'k1'),
      ...enqueueUpdate([], entry('a'), { amount: 5 }, 'k2'),
      ...enqueueAdd([], egg, 'Egg 2', 'k3')
    ]
    const r = await flush(list, async x => {
      if (x.key === 'k1') throw said(400)
      if (x.key === 'k2') throw said(404, 'not_found')
    })
    expect(r.refused.map(x => x.key)).toEqual(['k1'])
    expect(r.sent.map(x => x.key)).toEqual(['k2', 'k3'])
    expect(r.left).toEqual([])
  })

  it.each([
    ['a fault of the server', 500, undefined],
    ['the same entry being saved right now', 409, 'in_progress'],
    ['something else it says no to for now', 403, 'origin-mismatch']
  ])('keeps an item through %s (%i), and sends the ones behind it', async (_, status, code) => {
    const list = three()
    const seen: string[] = []
    const r = await flush(list, async x => {
      seen.push(x.key)
      if (x.key === 'k1') throw said(status, code)
    })
    expect(seen).toEqual(['k1', 'k2', 'k3']) // each once
    expect(r).toEqual({ left: [list[0]], sent: [list[1], list[2]], refused: [] })
  })

  it('keeps everything, in order, when the server has no time for it (429)', async () => {
    const list = three()
    let asked = 0
    const r = await flush(list, async x => {
      asked++
      if (x.key === 'k1') throw said(500)
      throw said(429, 'rate_limited')
    })
    expect(asked).toBe(2)
    expect(r).toEqual({ left: list, sent: [], refused: [] })
  })

  it('counts taking back a food the server never took as done', async () => {
    const list = enqueueDelete(three().slice(0, 1), { id: 'pending:k1', date: D }, 'x')
    expect(await flush(list, () => Promise.reject(said(404, 'not_found')))).toEqual({
      left: [],
      sent: list,
      refused: []
    })
  })

  it('keeps everything for a server that has no such calls yet', async () => {
    const list = enqueueDelete(enqueueAdd([], egg, 'Egg', 'k1'), entry('a'), 'k2')
    const old = Object.assign(new Error('old'), { status: 404, code: 'no-trpc' })
    expect(await flush(list, () => Promise.reject(old))).toEqual({ left: list, sent: [], refused: [] })
  })

  it('keeps everything while this device is signed out or Cloudflare Access stops it', async () => {
    const list = enqueueDelete(enqueueAdd([], egg, 'Egg', 'k1'), entry('a'), 'k2')
    for (const refusal of [{ status: 401 }, { status: 403, code: 'cf-access' }]) {
      const e = Object.assign(new Error('not let in'), refusal)
      expect(await flush(list, () => Promise.reject(e))).toEqual({ left: list, sent: [], refused: [] })
    }
  })

  it('still sends a change made to an add while it was on its way', () => {
    const sent = enqueueAdd(enqueueAdd(enqueueAdd([], egg, 'Egg', 'k1'), egg, 'Egg', 'k2'), egg, 'Egg', 'k3')
    const made = new Map(['k1', 'k2', 'k3'].map(k => [k, entry('e-' + k)]))
    let list = enqueueUpdate(sent, { id: 'pending:k1', date: D }, { amount: 2 }, 'x')
    list = enqueueDelete(list, { id: 'pending:k2', date: D }, 'x')
    const left = settle(list, { sent, refused: [] }, made, () => 'new')
    expect(left).toMatchObject([
      { op: 'update', id: 'e-k1', patch: { amount: 2 } },
      { op: 'delete', id: 'e-k2' }
    ])
  })
})
