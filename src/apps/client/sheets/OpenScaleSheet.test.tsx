// @vitest-environment happy-dom
// Bringing in openScale's history: nothing is read before it is allowed, nothing is saved before the yes.
import { act, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { WeighInLog } from '@forklift/core/scale-log'
import { addWeighIn } from '@forklift/core/weigh-ins'
import type { OpenScaleHistory, OpenScaleStatus, OpenScaleUser } from '../lib/openscale.ts'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const m = vi.hoisted(() => ({
  status: { there: true, permission: 'granted' } as OpenScaleStatus,
  users: [] as OpenScaleUser[],
  history: {} as Record<number, OpenScaleHistory>,
  fails: null as string | null,
  asked: [] as string[],
  sheet: null as ((close: () => void) => ReactElement) | null,
  log: {} as WeighInLog,
  full: false
}))
vi.mock('../lib/openscale.ts', async real => ({
  ...(await real<object>()),
  openScaleStatus: async () => m.status,
  allowOpenScale: async () => {
    m.asked.push('allow')
    return (m.status = { there: true, permission: 'granted' })
  },
  openScaleUsers: async () => {
    m.asked.push('users')
    if (m.fails) throw Object.assign(new Error('no'), { code: m.fails })
    return m.users
  },
  openScaleHistory: async (id: number) => {
    m.asked.push('history ' + id)
    return m.history[id]
  }
}))
vi.mock('../store/useStore.ts', () => ({ useStore: { getState: () => ({ S: m.log }) } }))
vi.mock('../store/gym-records.ts', () => ({
  saveGymRecords: async (edit: (log: WeighInLog) => void) => {
    edit(m.log)
    return !m.full
  }
}))
vi.mock('../lib/app-settings.ts', () => ({ openAppSettings: async () => m.asked.push('settings') }))
vi.mock('./shared.ts', () => ({ ui: () => ({ openSheet: (r: typeof m.sheet) => (m.sheet = r), toast: () => {} }) }))
import { openScaleSheet } from './OpenScaleSheet.tsx'

const T = Date.parse('2026-01-05T07:00:00Z')
const DAY = 86_400_000
const at = (day: number, kg: number, fat = 20) => ({
  t: T + day * DAY,
  values: { 'builtin.weight': [kg, 'kg'], 'builtin.body_fat': [fat, '%'], 'builtin.waist': [90, 'cm'] }
})
const names = { 'builtin.waist': { name: 'Waist', derived: false } }
let host: HTMLElement
let root: Root
const text = () => host.textContent
const open = () => {
  openScaleSheet()
  return act(async () => root.render(m.sheet?.(() => m.asked.push('close'))))
}
const press = (words: string) =>
  act(async () => {
    const b = [...host.querySelectorAll('button')].find(x => x.textContent.includes(words))
    expect(b, words).toBeDefined()
    b?.click()
  })
beforeEach(() => {
  const history = { weighIns: [at(0, 80), at(1, 80.2), at(2, 80.1)], names } as unknown as OpenScaleHistory
  Object.assign(m, {
    status: { there: true, permission: 'granted' },
    users: [{ id: 1, name: 'Robin' }],
    history: { 1: history, 2: { weighIns: [], names } },
    fails: null,
    asked: [],
    log: { unit: 'kg', bodyweight: [], bodyComp: {} },
    full: false
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

it('asks before it reads', async () => {
  m.status = { there: true, permission: 'ask' }
  await open()
  expect(m.asked).toEqual([])
  expect(text()).toContain('ForkLift only reads')
  await press('Allow reading')
  expect(m.asked).toEqual(['allow', 'users', 'history 1'])
  expect(text()).toContain('3 weigh-ins in openScale')
})

it('leads to the settings when Android does not ask any more, and goes on when it is back', async () => {
  m.status = { there: true, permission: 'blocked' }
  await open()
  await press('Open settings')
  m.status = { there: true, permission: 'granted' }
  await act(async () => document.dispatchEvent(new Event('visibilitychange')))
  expect(text()).toContain('Bring in 3 weigh-ins')
})

it('shows what would come, saves it only then, and takes it back', async () => {
  // The first came through Health Connect.
  addWeighIn(m.log, { d: '2026-01-05', at: null, w: 80, t: T, src: 'com.example.scale', id: 'h1' })
  const was = structuredClone(m.log)
  await open()
  expect(text()).toContain('New')
  expect(text()).toMatch(/6 Jan\S* 2026 to .*7 Jan\S* 2026/)
  expect(text()).toContain('get more values')
  expect(text()).toContain('Stays in openScale: Waist')
  expect(m.log).toEqual(was)
  await press('Bring in 2 weigh-ins')
  expect(text()).toContain('Brought in 2 weigh-ins')
  expect(m.log.bodyweight).toHaveLength(3)
  await press('Undo')
  expect(m.log).toEqual(was)
})

it('leaves nothing of it behind when the phone is full', async () => {
  await open()
  m.full = true
  await press('Bring in 3 weigh-ins')
  expect(text()).toContain('Nothing was brought in')
  expect(m.log.bodyweight).toEqual([])
  m.full = false
  await press('Try again')
  await press('Bring in 3 weigh-ins')
  expect(m.log.bodyweight).toHaveLength(3)
})

it('has nothing to do the second time', async () => {
  await open()
  await press('Bring in 3 weigh-ins')
  await act(async () => root.render(null))
  await open()
  expect(text()).toContain('There is nothing new')
  await press('Close')
  expect(m.asked.at(-1)).toBe('close')
})

it('lets you say who you are, and change it', async () => {
  m.users = [
    { id: 1, name: 'Robin' },
    { id: 2, name: '' }
  ]
  await open()
  expect(m.asked).toEqual(['users'])
  await press('No name')
  expect(text()).toContain('no weigh-ins of this person')
  await press('Somebody else')
  await press('Robin')
  expect(text()).toContain('Bring in 3 weigh-ins')
})

it('says what is wrong', async () => {
  m.fails = 'old'
  await open()
  expect(text()).toContain('too old')
  m.fails = null
  m.users = []
  await press('Try again')
  expect(text()).toContain('Nobody is set up')
})
