import { beforeEach, expect, it, vi } from 'vitest'
import { claimOldFood, countFood, saveList } from './food-waiting.ts'

const ANN = 'https://a.example.com|ann'
const FOOD = [{ key: '1' }, { key: '2' }]
let kept: Map<string, string>
let refuse: (key: string) => boolean

beforeEach(() => {
  kept = new Map()
  refuse = () => false
  vi.stubGlobal('localStorage', {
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
const move = () => claimOldFood('https://a.example.com', 'ann')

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
