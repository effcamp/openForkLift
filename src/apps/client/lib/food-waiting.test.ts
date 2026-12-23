import { beforeEach, expect, it, vi } from 'vitest'
import { claimFood, countFood, saveList } from './food-waiting.ts'

const ANN = 'https://a.example.com|ann'
const FOOD = [{ key: '1' }, { key: '2' }]
let kept: Map<string, string>
let refuse: (key: string) => boolean

beforeEach(() => {
  kept = new Map()
  refuse = () => false
  vi.stubGlobal('localStorage', {
    get length() {
      return kept.size
    },
    key: (i: number) => [...kept.keys()][i] ?? null,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (refuse(k)) throw new Error('full')
      kept.set(k, v)
    },
    removeItem: (k: string) => {
      if (refuse(k)) throw new Error('stopped')
      kept.delete(k)
    }
  })
  saveList('outbox', FOOD, '')
})
const move = () => claimFood('https://a.example.com', 'ann', [])

it('lists stopped halfway to their account are there, and once after the next start', () => {
  refuse = k => k === 'forklift_food_outbox' // the app is gone before the old list is
  move()
  expect(countFood(ANN)).toBe(2)
  refuse = () => false
  move()
  expect([countFood(ANN), countFood('')]).toEqual([2, 0])
})

it('lists for which there is no room twice still move, and stay where they are when there is none at all', () => {
  refuse = k => k.includes('ann') && kept.has('forklift_food_outbox')
  move()
  expect([countFood(ANN), countFood('')]).toEqual([2, 0])

  saveList('outbox', [], ANN)
  saveList('outbox', FOOD, '')
  refuse = k => k.includes('ann')
  move()
  expect([countFood(ANN), countFood('')]).toEqual([0, 2])
})

it('lists an app killed at a change of address left under the old one go along, but not those of kept changes', () => {
  const [old, other] = ['https://old.example.com|ann', 'https://old.example.com|bob']
  for (const whose of [old, other]) saveList('pantry', FOOD, whose)
  claimFood('https://a.example.com', 'ann', [old])
  expect([countFood(ANN), countFood(old)]).toEqual([2, 2])
  claimFood('https://a.example.com', 'ann', [])
  expect([countFood(ANN), countFood(old), countFood(other)]).toEqual([4, 0, 2])
})
