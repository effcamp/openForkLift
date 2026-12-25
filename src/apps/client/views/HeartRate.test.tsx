// @vitest-environment happy-dom
// Heart rate zones (#603): the card, the page, a day and the sheet, with the server's answers made up.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HeartDay as Day } from '@forklift/core/heart-zones'
import type { State } from '@forklift/core/model'
import { addDays, instantAt } from '@forklift/core/time'
import type * as Api from '../lib/api.ts'
import HeartDay from './HeartDay.tsx'
import HeartRate from './HeartRate.tsx'
import { HeartZonesCard } from './stats/HeartZonesCard.tsx'
import { forgetHeartView } from '../lib/heart-view.ts'
import { queryClient, trpc } from '../lib/query.ts'
import { heartZonesSheet } from '../sheets.tsx'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { answered } from '../test/utils/trpc.ts'

type Input = { from: string; to: string; limits: number[]; date: string }
let answer: (path: string, input: Input) => unknown
const asked: [string, Input][] = []
vi.mock('../lib/api.ts', async original => ({
  ...(await original<typeof Api>()),
  trpcFetch: (await import('../test/utils/trpc.ts')).fakeTrpcFetch((path, input) => {
    asked.push([path, input as Input])
    return answer(path, input as Input)
  })
}))

const LIMITS = [110, 130, 160] as [number, number, number]
const day = (d: string, over: Partial<Day['minutes']> = {}, measured = 1000): Day => ({
  day: d,
  measured,
  minutes: { lifting: [0, 0, 0], activity: [0, 0, 0], rest: [0, 0, 0], ...over }
})
const DAYS = [
  day('2026-05-20', { activity: [10, 5, 0] }),
  day('2026-06-02', { rest: [7, 0, 0] }, 300),
  day('2026-06-08', { lifting: [20, 12, 0] }),
  day('2026-06-09', { activity: [30, 40, 5], lifting: [3, 0, 0] }),
  day('2026-06-10')
]
const about = { first: '2026-05-18', last: '2026-06-10', resting: 58, lastUpload: instantAt('2026-06-10', '10:00') }
const days = (i: Input) => DAYS.filter(d => d.day >= i.from && d.day <= i.to)
/** From the first of May on, the beats of each day; null is a day without. */
const resting = (bpm: (number | null)[], app: number[] = [], from = '2026-05-01') => {
  const all = bpm.flatMap((b, i) => (b === null ? [] : [{ day: addDays(from, i), bpm: b, app: app[i] ?? 0 }]))
  return {
    apps: [...new Set(all.map(d => d.app))].map(n => 'com.example.' + n),
    day: all.map(d => d.day),
    bpm: all.map(d => d.bpm),
    app: all.map(d => d.app)
  }
}
const RESTING = resting(Array.from({ length: 41 }, (_, i) => (i >= 12 && i < 24 ? null : i < 12 ? 60 : 56)))
const server = (path: string, input: Input) => {
  if (path === 'health.heartResting') return RESTING
  if (path === 'health.heart') return about
  if (path === 'health.heartDays') return days(input)
  throw Object.assign(new Error('no such call: ' + path), { status: 404 })
}

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root | undefined
let host: HTMLElement
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: instantAt('2026-06-10', '12:00') })
  answer = server
  asked.length = 0
  queryClient.clear()
  forgetHeartView()
  useStore.setState({ user: { id: 'u1', name: 'Lifter' } })
})
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  vi.useRealTimers()
})
const S = (over: Partial<State>) =>
  useStore.setState({ S: { ...useStore.getState().S, birthYear: undefined, heartZones: { limits: LIMITS }, ...over } })

/** An answer asks for the next one: whether there is anything, then the months. */
const settled = async () => {
  for (let i = 0; i < 3; i++) await act(answered)
}

async function show(at: string, over: Partial<State> = {}) {
  S(over)
  host = document.createElement('div')
  await act(async () => {
    root = createRoot(host)
    root.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[at]}>
          <Routes>
            <Route path="/stats" element={<HeartZonesCard />} />
            <Route path="/stats/heart" element={<HeartRate />} />
            <Route path="/stats/heart/:day" element={<HeartDay />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
  })
  await settled()
}
const plain = (el: Element | null | undefined) => (el?.textContent ?? '').replaceAll('\u00a0', ' ')
const text = () => plain(host)
const press = async (label: RegExp) => {
  const b = [...host.querySelectorAll('button')].find(x =>
    label.test((x.getAttribute('aria-label') ?? plain(x)).replaceAll('\u00a0', ' '))
  )
  if (!b) throw new Error('no button ' + String(label))
  act(() => b.click())
  await settled()
}
const parts = () =>
  [...host.querySelectorAll('.hz-big')].map(
    p => plain(p.querySelector('.hz-head')) + ' | ' + plain(p.querySelector('p'))
  )

it('adds up this week, lifting apart from the rest, and says how much was measured', async () => {
  await show('/stats/heart')
  expect(parts()).toEqual([
    'Lifting35 min | Moderate 23 min · Vigorous 12 min',
    'Other activities1 h 15 min | Moderate 30 min · Vigorous 40 min · Peak 5 min',
    'Rest of the day0 min |  '
  ])
  // 3000 of the 3480 minutes from Monday, midnight, to when the phone last sent them
  expect(text()).toContain('Measured 86 % of the time')
  expect(text()).toContain('Tue 9 JunLifting 3 min · Other activities 1 h 15 min')
  expect(text()).toContain('Wed 10 Jun0 min in the zones')
  expect(text()).not.toMatch(/light/i)
  // The newest month first, and none from before there was anything.
  expect(asked.filter(([p]) => p === 'health.heartDays').map(([, i]) => i.from)).toEqual(['2026-06-01', '2026-05-01'])
})

it('a tap opens another week, and months are the sum of the same days', async () => {
  await show('/stats/heart')
  await press(/^1 Jun to 7 Jun: Moderate 7 min/)
  expect(parts()[2]).toBe('Rest of the day7 min | Moderate 7 min')
  expect(text()).toContain('Sun 7 JunNothing measured')
  await press(/Months$/)
  expect(parts()).toEqual([
    'Lifting35 min | Moderate 23 min · Vigorous 12 min',
    'Other activities1 h 15 min | Moderate 30 min · Vigorous 40 min · Peak 5 min',
    'Rest of the day7 min | Moderate 7 min'
  ])
  await press(/^May 2026: Moderate 10 min/)
  expect(parts()[1]).toBe('Other activities15 min | Moderate 10 min · Vigorous 5 min')
})

it('back from a day the week picked is still there, and from Stats it starts anew', async () => {
  await show('/stats/heart')
  await press(/All$/)
  await press(/^1 Jun to 7 Jun: Moderate 7 min/)
  await press(/^\w+ [1-7] Jun/)
  expect(text()).not.toContain('Rest of the day7 min')
  await press(/^Heart rate$/)
  expect(parts()[2]).toBe('Rest of the day7 min | Moderate 7 min')
  expect(host.querySelector('.hz-rest [aria-pressed="true"]')?.textContent).toBe('All')
  // Months too.
  await press(/Months$/)
  await press(/^May 2026: Moderate 10 min/)
  await press(/^\w+ \d+ May/)
  await press(/^Heart rate$/)
  expect(parts()[1]).toBe('Other activities15 min | Moderate 10 min · Vigorous 5 min')
  act(() => root?.unmount())
  await show('/stats')
  await press(/Heart rate zones/)
  expect(parts()[0]).toBe('Lifting35 min | Moderate 23 min · Vigorous 12 min')
  expect(text()).toContain('Tue 9 Jun')
})

it('days the phone has not sent are not days without heart rate', async () => {
  const sent = { ...about, lastUpload: instantAt('2026-06-08', '22:00') }
  answer = (path, input) => (path === 'health.heart' ? sent : days(input).filter(d => d.day < '2026-06-09'))
  await show('/stats/heart')
  // 1000 of the 1320 minutes up to then
  expect(text()).toContain('Measured 76 % of the time')
  expect(text()).toContain('Wed 10 JunNothing here yet')
  expect(text()).toContain('Tue 9 JunNothing here yet')
  // Nor are those from before the first one.
  await press(/^18 May to 24 May: /)
  expect(text()).toContain('Tue 19 MayNothing measured')
  expect(text()).not.toContain('Sun 17 May')
})

it('asks again for the months more was sent of', async () => {
  await show('/stats/heart')
  asked.length = 0
  answer = (path, input) =>
    path === 'health.heart' ? { ...about, first: '2026-05-02', lastUpload: about.lastUpload + 1 } : server(path, input)
  await act(async () => {
    await queryClient.invalidateQueries({ queryKey: trpc.health.heart.queryKey() })
  })
  await settled()
  // June for the last days, May for the earlier ones.
  expect(asked.map(([p, i]) => p + ' ' + (i?.from ?? ''))).toEqual([
    'health.heart ',
    'health.heartDays 2026-06-01',
    'health.heartDays 2026-05-01',
    'health.heartResting '
  ])
})

it('a month that did not come is not one without minutes', async () => {
  answer = (path, input) => {
    if (path === 'health.heartDays' && input.from === '2026-05-01')
      throw Object.assign(new Error('Too busy'), { status: 400 })
    return server(path, input)
  }
  await show('/stats/heart')
  expect(text()).toContain('Too busy')
  expect(parts()[0]).toContain('Lifting35 min')
  // Monday 25 May to Sunday 31 May lies in it.
  await press(/^25 May to 31 May: Not read yet$/)
  expect(text()).toContain('Not read yet')
  expect(text()).not.toContain('Nothing measured')
  expect(parts()[0]).toContain('Lifting–')
})

it('without an age it asks, and counts nothing', async () => {
  const user = (path: string, input: Input) =>
    path === 'food.me.get' ? { user: { settings: { profile: null } } } : server(path, input)
  answer = user
  await show('/stats/heart', { heartZones: null })
  expect(text()).toContain('Tell ForkLift your year of birth')
  expect(asked.some(([p]) => p === 'health.heartDays')).toBe(false)
  act(() => root?.unmount())
  await show('/stats', { heartZones: null })
  expect(text()).toContain('Set your zones')
  act(() => root?.unmount())
  // One only the food setup has, which is on its way first.
  let known = (_: unknown) => {}
  answer = (path, input) => (path === 'food.me.get' ? new Promise(r => (known = r)) : server(path, input))
  queryClient.clear()
  await show('/stats/heart', { heartZones: null })
  expect(text()).toContain('Loading…')
  known({ user: { settings: { profile: { birthYear: 1986 } } } })
  await settled()
  expect(text()).toContain('107 · 131 · 162 bpm')
  act(() => root?.unmount())
  answer = user
  queryClient.clear()
  // 220 - 40 = 180, and 58 at rest: 40, 60 and 85 % of the way.
  await show('/stats/heart', { heartZones: null, birthYear: 1986 })
  expect(text()).toContain('107 · 131 · 162 bpm')
  expect(text()).toContain('The same ones count for every week')
})

const card = () => [...host.querySelectorAll('.card')].find(c => plain(c).startsWith('Resting heart rate'))
const lines = () =>
  [...(card()?.querySelectorAll('polyline') ?? [])].map(l => l.getAttribute('points')?.split(' ').length)

it('the resting heart rate: its latest average, where it was, and no line over the days without', async () => {
  await show('/stats/heart')
  expect(plain(card())).toContain(
    'Resting heart rate56 bpmAverage of the days measured in the week up to Wed 10 Jun. The line below lies between 56 and 60 bpm.'
  )
  // From the third day of each stretch on: the second begins twelve days after the first.
  expect(lines()).toEqual([10, 15])
  expect(plain(card())).not.toContain('another app')
  expect(card()?.querySelector('svg')?.getAttribute('aria-label')).toBe(
    'Resting heart rate: Fri 1 May 60 bpm to Wed 10 Jun 56 bpm, Trend 60 bpm to 56 bpm'
  )
})

it('is there without zones too, and says when there is none, or none lately', async () => {
  answer = (path, input) => (path === 'food.me.get' ? { user: { settings: { profile: null } } } : server(path, input))
  await show('/stats/heart', { heartZones: null })
  expect(card()).toBeDefined()
  act(() => root?.unmount())
  queryClient.clear()
  answer = (path, input) => (path === 'health.heartResting' ? resting([]) : server(path, input))
  await show('/stats/heart')
  expect(plain(card())).toBe(
    'Resting heart rateThere is none on your server. Your watch app has to save it to Health Connect.'
  )
  act(() => root?.unmount())
  queryClient.clear()
  // Two days, two weeks apart, and long ago.
  const old = resting([60, ...Array.from({ length: 13 }, () => null), 63], [], '2025-11-01')
  answer = (path, input) => (path === 'health.heartResting' ? old : server(path, input))
  await show('/stats/heart')
  expect(plain(card())).toContain('63 bpmMeasured on Sat, 15 Nov 2025.')
  // Dots, and nothing between them.
  expect(lines()).toEqual([1, 1])
  await press(/3M$/)
  expect(plain(card())).toContain('Nothing was measured in the time picked here.')
  expect(card()?.querySelector('svg')).toBeNull()
})

it('two apps have a line each, and it says so', async () => {
  // The last day is a third one's, which has no average yet.
  const two = resting([60, 60, 60, 60, 70, 70, 70, 70, 90], [0, 0, 0, 0, 1, 1, 1, 1, 2])
  answer = (path, input) => (path === 'health.heartResting' ? two : server(path, input))
  await show('/stats/heart')
  expect(lines()).toEqual([2, 2])
  expect(plain(card())).toContain('70 bpm')
  expect(plain(card())).toContain('The line below lies at 70 bpm.')
  expect(plain(card())).toContain('The fainter line comes from another app')
})

it('an average of long ago is not today’s, and two apps’ days say so without a line too', async () => {
  // Every day in November, every fourth since May.
  const few = resting([58, null, null, null, 59, null, null, null, 60], [1, 0, 0, 0, 1, 0, 0, 0, 0])
  const old = resting([70, 70, 70, 70], [], '2025-11-01')
  const both = {
    apps: [...new Set([...old.apps, ...few.apps])],
    day: [...old.day, ...few.day],
    bpm: [...old.bpm, ...few.bpm],
    app: [...old.app, ...few.app]
  }
  answer = (path, input) => (path === 'health.heartResting' ? both : server(path, input))
  await show('/stats/heart')
  expect(plain(card())).toContain('60 bpmMeasured on Sat 9 May. The line below lies at 70 bpm.')
  await press(/3M$/)
  expect(plain(card())).not.toContain('70 bpm')
  expect(plain(card())).toContain('Some of these days come from another app')
})

it('resting days that did not come say so, and those from before stay', async () => {
  const down = (path: string, input: Input) => {
    if (path === 'health.heartResting') throw Object.assign(new Error('Too busy'), { status: 400 })
    return server(path, input)
  }
  answer = down
  await show('/stats/heart')
  expect(plain(card())).toContain('Too busy')
  expect(parts()[0]).toContain('Lifting35 min')
  act(() => root?.unmount())
  queryClient.clear()
  answer = (path, input) => (path === 'health.heartResting' ? new Promise(() => {}) : server(path, input))
  await show('/stats/heart')
  expect(plain(card())).toBe('Resting heart rateLoading…')
  act(() => root?.unmount())
  queryClient.clear()
  answer = server
  await show('/stats/heart')
  answer = down
  await act(async () => {
    await queryClient.invalidateQueries({ queryKey: trpc.health.heartResting.queryKey() })
  })
  await settled()
  expect(plain(card())).toContain('56 bpm')
  expect(plain(card())).toContain('Your server did not answer. This was read')
})

it('without heart rate on the server it says what to switch on, and Stats has no card', async () => {
  answer = path =>
    path === 'health.heartResting' ? resting([]) : { first: null, last: null, resting: null, lastUpload: null }
  await show('/stats/heart')
  expect(text()).toContain('Send all Health Connect data to my server')
  expect(card()).toBeUndefined()
  act(() => root?.unmount())
  await show('/stats')
  expect(text()).toBe('')
})

it('the card has this week, with its bars said in words', async () => {
  await show('/stats')
  expect(text()).toContain('This weekMeasured 86 % of the time')
  expect(text()).toContain('Lifting35 minModerate 23 min · Vigorous 12 min')
  const said = plain({ textContent: host.querySelectorAll('.zbars')[1]?.getAttribute('aria-label') } as Element)
  expect(said).toBe('Other activities, week by week: 15 min, Nothing measured, 0 min, 1 h 15 min')
})

it('a day has its line, a gap in it, its minutes and what was done', async () => {
  const start = instantAt('2026-06-09', '00:00')
  const at = (hhmm: string) => instantAt('2026-06-09', hhmm)
  const minutes = [...Array(60).keys()].map(i => at('10:00') / 60_000 + (i < 30 ? i : i + 60))
  answer = (path, input) =>
    path === 'health.heartDay'
      ? {
          date: input.date,
          start,
          end: start + 86_400_000,
          zones: [{ from: start, offset: 0 }],
          minutes,
          bpm: minutes.map((_, i) => (i < 30 ? 120 : 90)),
          measured: 60,
          lowest: 90,
          highest: 120,
          spans: [{ part: 'lifting', start: at('10:00'), end: at('10:20') }],
          marks: [{ part: 'lifting', start: at('10:00'), end: at('10:20'), name: 'Push day' }]
        }
      : server(path, input)
  await show('/stats/heart/2026-06-09')
  expect(text()).toContain('Lowest 90, highest 120')
  expect(text()).toContain('LiftingModerate 20 min20 min')
  expect(text()).toContain('Rest of the dayModerate 10 min10 min')
  expect(text()).toContain('Push day')
  // Two lines: nothing is drawn through the hour without readings.
  expect(host.querySelector('.hgraph svg > path')?.getAttribute('d')?.match(/M/g)).toHaveLength(2)
  // Peak is in the picture although the day never came near it, and neither it nor the line touches the top.
  const peak = [...host.querySelectorAll('.hgraph line')].find(l => l.getAttribute('stroke') === 'var(--red)')
  expect(peak?.parentElement?.textContent).toBe('160')
  expect(Number(peak?.getAttribute('y1'))).toBeGreaterThan(20)
})

it('two nights in a day say which is which', async () => {
  const start = Date.UTC(2026, 5, 9)
  const [HOUR, end] = [3_600_000, start + 86_400_000]
  const sleep = (from: number, to: number) => ({ part: 'sleep', start: from, end: to, name: '' })
  answer = (path, input) =>
    path === 'health.heartDay'
      ? {
          day: input.date,
          start,
          end,
          zones: [{ from: start, offset: 0 }],
          minutes: [],
          bpm: [],
          measured: 0,
          lowest: null,
          highest: null,
          spans: [],
          marks: [
            sleep(start - HOUR, start + 7 * HOUR),
            sleep(start + 13 * HOUR, start + 14 * HOUR),
            sleep(end - HOUR, end + 7 * HOUR)
          ]
        }
      : server(path, input)
  await show('/stats/heart/2026-06-09')
  expect(text()).toContain('SleepUntil 7:00 AMSleep1:00 PM to 2:00 PMSleepFrom 11:00 PM')
})

it('the sheet keeps typed limits only when they go up', async () => {
  await show('/stats/heart', { heartZones: null, birthYear: 1986 })
  act(() => void heartZonesSheet())
  const sheet = useUI.getState().sheets.at(-1)
  if (!sheet) throw new Error('no sheet')
  act(() => root?.unmount())
  const close = vi.fn<() => void>()
  await act(async () => {
    root = createRoot(host)
    root.render(<QueryClientProvider client={queryClient}>{sheet.render(close)}</QueryClientProvider>)
  })
  await settled()
  expect(text()).toContain('from 107 · 131 · 162')
  await press(/^Type them in$/)
  const first = host.querySelector('input')
  const type = (v: string) =>
    act(() => {
      if (!first) return
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(first, v)
      first.dispatchEvent(new Event('input', { bubbles: true }))
      first.dispatchEvent(new Event('focusout', { bubbles: true }))
    })
  type('140')
  expect(text()).toContain('Each one has to be higher than the one before.')
  type('112')
  await press(/^Save$/)
  expect(close).toHaveBeenCalled()
  expect(useStore.getState().S.heartZones).toEqual({ limits: [112, 131, 162] })
})
