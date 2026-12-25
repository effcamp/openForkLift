// @vitest-environment happy-dom
// A row of scans: every card says what was scanned last, never what an earlier, slower lookup found.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { aFood } from '../test/utils/food-fixtures.ts'
import { fakeServer } from '../test/utils/food-server.ts'
import { pantryServer } from '../test/utils/pantry-server.ts'
import { flushPantry, pantry, usePantryWaiting } from '../store/usePantry.ts'
import { _forgetNames } from './food-names.ts'
import { putAwaySession } from './put-away.ts'
import { queryClient, trpc } from './query.ts'
import type { ScanCard } from './scan.ts'

const OATS = '2001234510028'
const SKYR = '2001234510011'
const NOBODY = '4006381333931'
let p: ReturnType<typeof pantryServer>
let s: ReturnType<typeof fakeServer>
let cards: ScanCard[]
let closed: number
let session: ReturnType<typeof putAwaySession>
const last = () => cards.at(-1)
const scan = (value: string) => session.scanned({ value, fmt: 'ean13' })
const says = (title: string, text: string) => vi.waitFor(() => expect(last()).toMatchObject({ title, text }))
const buttons = () => last()?.buttons.map(b => b.label)

beforeEach(async () => {
  queryClient.clear()
  localStorage.clear()
  _forgetNames()
  usePantryWaiting.setState({ waiting: [] })
  p = pantryServer([
    aFood(1, 'Rolled oats', { brand: 'Mill & Co', barcode: OATS }),
    aFood(2, 'Skyr', { barcode: SKYR })
  ])
  s = fakeServer(p.procedures)
  await queryClient.query(trpc.food.pantry.list.queryOptions())
  cards = []
  closed = 0
  session = putAwaySession(
    c => {
      cards.push(c)
    },
    () => {
      closed++
    }
  )
})
afterEach(() => vi.unstubAllGlobals())

it('says what each one is, and counts it once', async () => {
  scan(OATS)
  expect(last()).toMatchObject({ title: OATS, text: 'Looking it up' })
  await says('Rolled oats', 'Mill & Co · In your pantry')
  expect(buttons()).toEqual(['Undo'])
  scan(SKYR)
  await says('Skyr', 'In your pantry')
  expect(last()?.tally).toBe('2 put away')
  scan(OATS)
  await says('Rolled oats', 'Mill & Co · Already in your pantry')
  expect(buttons()).toEqual([])
  expect(last()?.tally).toBe('2 put away')
  expect(p.has()).toEqual(['Skyr', 'Rolled oats'])
})

it('is named by what this person calls it, once known and when scanned again', async () => {
  const items = [{ foodId: aFood(1, '').id, names: ['porridge'], name: 'Rolled oats', brand: 'Mill & Co' }]
  queryClient.setQueryData(trpc.food.foodNames.list.queryKey(), { items })
  scan(OATS)
  await says('porridge', 'Mill & Co · In your pantry')
  scan(OATS)
  expect(last()).toMatchObject({ title: 'porridge', text: 'Already in your pantry' })
})

it('Undo takes the last one out', async () => {
  scan(OATS)
  await says('Rolled oats', 'Mill & Co · In your pantry')
  session.pressed('undo')
  expect(last()).toMatchObject({ text: 'Taken out again', tally: '' })
  await vi.waitFor(() => expect(p.has()).toEqual([]))
})

it('what nobody knows is kept and counted, and can be filled in at once', async () => {
  scan(NOBODY)
  await says('Not known yet', 'Its barcode is kept. Fill it in now, or later from the pantry.')
  expect(buttons()).toEqual(['Fill in', 'Undo'])
  scan(OATS)
  await says('Rolled oats', 'Mill & Co · In your pantry')
  expect(last()?.tally).toBe('2 put away · 1 not known yet')
  scan(NOBODY)
  await says('Not known yet', 'Its barcode is kept. Fill it in now, or later from the pantry.')
  session.pressed('fill')
  expect(closed).toBe(1)
  expect(session.result()).toEqual({ fill: NOBODY })
  expect(p.has()).toEqual(['Rolled oats', NOBODY])
})

it('a slow lookup does not cover the next one', async () => {
  let answer: (() => void) | undefined
  const { procedures } = p
  fakeServer({
    ...procedures,
    'food.pantry.put': async (w: { barcode: string }) => {
      if (w.barcode === NOBODY) await new Promise<void>(r => (answer = r))
      return procedures['food.pantry.put'](w)
    }
  })
  scan(NOBODY)
  scan(OATS)
  await says('Rolled oats', 'Mill & Co · In your pantry')
  answer?.()
  await vi.waitFor(() => expect(last()?.tally).toBe('2 put away · 1 not known yet'))
  expect(last()?.title).toBe('Rolled oats')
})

it('without a connection it is kept, and what was there before cannot be undone away', async () => {
  scan(OATS)
  await says('Rolled oats', 'Mill & Co · In your pantry')
  s.online = false
  scan(SKYR)
  await says(SKYR, 'No connection. It is kept, and looked up later.')
  expect(last()?.tally).toBe('2 put away')
  scan(OATS)
  await vi.waitFor(() => expect(usePantryWaiting.getState().waiting).toHaveLength(2))
  expect(last()).toMatchObject({ title: 'Rolled oats', text: 'Already in your pantry', buttons: [] })
})

it('with too many lookups it is kept, says why, and is looked up later; what needs no lookup goes past it', async () => {
  const { procedures } = p
  let busy = true
  fakeServer({
    ...procedures,
    'food.pantry.put': (w: { barcode: string }) => {
      if (busy && w.barcode !== OATS)
        throw Object.assign(new Error('busy'), { status: 429, code: 'provider_rate_limited' })
      return procedures['food.pantry.put'](w)
    }
  })
  const why = 'Too many lookups in the last minute. It is kept, and looked up soon.'
  scan(SKYR)
  await says(SKYR, why)
  scan(OATS)
  await says('Rolled oats', 'Mill & Co · In your pantry')
  scan(NOBODY)
  await says(NOBODY, why)
  expect(last()?.tally).toBe('3 put away')
  await flushPantry()
  expect(p.has()).toEqual(['Rolled oats'])
  expect(usePantryWaiting.getState().waiting).toHaveLength(2)
  busy = false
  await flushPantry()
  expect(p.has()).toEqual([NOBODY, 'Skyr', 'Rolled oats'])
})

it('Undo leaves alone what was there before, when the phone never got to read the list', async () => {
  await pantry.put({ barcode: OATS })
  queryClient.clear()
  s.online = false
  scan(OATS)
  await says(OATS, 'No connection. It is kept, and looked up later.')
  session.pressed('undo')
  expect(last()).toMatchObject({ text: 'Taken out again' })
  s.online = true
  await flushPantry()
  expect(p.has()).toEqual(['Rolled oats'])
})
