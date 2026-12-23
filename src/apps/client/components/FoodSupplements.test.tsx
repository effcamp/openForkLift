// @vitest-environment happy-dom
// The diary's supplements: the next one to take is on top and what was taken below (#546), and the
// rows that move for it never put another supplement under a tap that was meant for the last one.
import { act } from 'react'
import { beforeEach, expect, it } from 'vitest'
import type { Intake, StackItem } from '@forklift/contract/food/types'
import { foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { id } from '../test/utils/food-fixtures.ts'
import { Refuse } from '../test/utils/food-server.ts'
import { DOUBLE_TAP_MS, MOVED_MS, SupplementsToday } from './FoodSupplements.tsx'

const DAY = '2026-04-21'
const DOSES: [string, string][] = [
  ['Creatine', '08:00'],
  ['Zinc', '08:00'],
  ['Fibre', '12:00'],
  ['Omega', '12:00'],
  ['Magnesium', '21:30']
]
let taken: Intake[]
let made: number

const stack = (): StackItem[] =>
  DOSES.map(([name, time], n) => ({
    id: id(100 + n),
    supplementId: id(n + 1),
    schedule: { times: [time], days: [], servings: 1 },
    snooze: null,
    active: true,
    favourite: false,
    countsTowardTotals: true,
    supplement: {
      id: id(n + 1),
      ownerId: 'u',
      source: 'user',
      brand: null,
      name,
      category: 'other',
      form: 'capsule',
      servingQuantity: 1,
      servingUnit: 'capsule',
      servingWeightG: null,
      barcode: null,
      license: '',
      attribution: '',
      sourceUrl: null,
      ingredients: []
    },
    today: {
      doses: [{ time, servings: 1, taken: taken.some(i => i.supplementId === id(n + 1)) }],
      intakeCount: 0
    }
  }))

const screen = foodScreen()
beforeEach(async () => {
  taken = []
  made = 0
  serveFood({
    'food.stack.list': () => ({ items: stack() }),
    'food.intakes.list': () => ({ items: taken }),
    'food.intakes.take': (b: Pick<Intake, 'supplementId' | 'date' | 'scheduledTime' | 'servings'>) => {
      if (taken.some(i => i.supplementId === b.supplementId)) throw new Refuse(409, 'already_taken')
      const name = DOSES.find((_, n) => id(n + 1) === b.supplementId)?.[0] ?? ''
      const intake: Intake = {
        ...b,
        id: id(200 + ++made),
        takenAt: '2026-04-21T12:00:00.000Z',
        countsTowardTotals: true,
        snapshot: { name, brand: null, servingQuantity: 1, servingUnit: 'capsule' }
      }
      taken = [...taken, intake]
      return { intake }
    },
    'food.intakes.remove': ({ id: which }: { id: string }) => {
      taken = taken.filter(i => i.id !== which)
      return { ok: true }
    }
  })
  await screen.open('/', { '/': <SupplementsToday date={DAY} /> })
  await screen.get('Take')
})

const wait = (ms: number) => act(async () => new Promise(r => setTimeout(r, ms)))
const rows = () => [...document.querySelectorAll('.lrow .lrow-t')].map(r => r.textContent)
const names = () => taken.map(i => i.snapshot.name)
/** A tap on whatever is there by now, a button that cannot be used included. */
const tapNow = (what: RegExp, nth = 0) =>
  act(async () =>
    [...document.querySelectorAll<HTMLElement>('main .btn')].filter(b => what.test(b.textContent))[nth]?.click()
  )

it('moves what is taken below what is still to take, and Undo puts it back', async () => {
  await screen.tap('Take', 2)
  await screen.until(() => expect(rows()).toEqual(['Creatine', 'Zinc', 'Omega', 'Magnesium', 'Fibre']))
  await screen.until(() => expect(screen.said()).toBe('Marked as taken'))
  await wait(MOVED_MS)
  await screen.tap('Take')
  await screen.until(() => expect(rows()).toEqual(['Zinc', 'Omega', 'Magnesium', 'Creatine', 'Fibre']))
  expect(screen.page()).toMatch(/9:30\sPM.*Magnesium.*Taken.*Creatine.*8:00\sAM.*Fibre.*12:00\sPM/)
  await screen.until(() => expect(taken).toHaveLength(2))
  await screen.tap('Undo')
  await screen.until(() => expect(rows()).toEqual(['Creatine', 'Zinc', 'Omega', 'Magnesium', 'Fibre']))
})

it('takes one with a double tap, and none with a tap as the rows move', async () => {
  await screen.tap('Take')
  await wait(200)
  expect(rows()[0]).toBe('Creatine')
  await tapNow(/^Take$/)
  await screen.until(() => expect(rows()[0]).toBe('Zinc'))
  await tapNow(/^Take$/)
  await wait(MOVED_MS)
  expect(names()).toEqual(['Creatine'])
  await tapNow(/^Take$/)
  await screen.until(() => expect(names()).toEqual(['Creatine', 'Zinc']))
})

it('takes all of one time with a double tap, not those of the next', async () => {
  await screen.tap('Take all (2)')
  await wait(200)
  await tapNow(/^Take all/)
  await wait(DOUBLE_TAP_MS)
  expect(rows()).toEqual(['Fibre', 'Omega', 'Magnesium', 'Creatine', 'Zinc'])
  expect(names()).toEqual(['Creatine', 'Zinc'])
  expect(screen.said()).toBe('2 supplements taken')
})

it('takes the rest of a time with “Take all” right after one of them', async () => {
  await screen.tap('Take')
  await screen.until(() => expect(names()).toEqual(['Creatine']))
  await screen.tap('Take all (2)')
  await screen.until(() => expect(rows()).toEqual(['Fibre', 'Omega', 'Magnesium', 'Creatine', 'Zinc']))
  expect(names()).toEqual(['Creatine', 'Zinc'])
})
