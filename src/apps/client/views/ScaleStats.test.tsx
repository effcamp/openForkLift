// @vitest-environment happy-dom
// Everything the scale says, over time (#587): what the page says with much, little and no data.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it } from 'vitest'
import { addDays, instantAt, today } from '@forklift/core/time'
import type { State } from '@forklift/core/model'
import ScaleStats from './ScaleStats.tsx'
import { queryClient } from '../lib/query.ts'
import { useStore } from '../store/useStore.ts'

let root: Root | undefined
let host: HTMLElement
afterEach(() => act(() => root?.unmount()))

/** Made-up mornings, `ago` days back: the weight and what the scale worked out. */
const morning = (ago: number, w: number, body?: Record<string, number>) => {
  const d = addDays(today(), -ago)
  const t = instantAt(d, '07:10')
  const reading = { id: 's' + ago, d, at: '07:10', w, t, ...(body ? { src: 'scale', seen: { t, kg: w }, body } : {}) }
  return { d, w, t, ins: [reading] }
}
const days = (n: number, of: (ago: number) => ReturnType<typeof morning>) =>
  Array.from({ length: n }, (_, i) => of(n - 1 - i))

function show(S: Partial<State>, at = '/stats/scale') {
  useStore.setState({ S: { ...useStore.getState().S, unit: 'kg', heightCm: 200, bodyComp: {}, bodyweight: [], ...S } })
  host = document.createElement('div')
  act(() => {
    root = createRoot(host)
    root.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[at]}>
          <ScaleStats />
        </MemoryRouter>
      </QueryClientProvider>
    )
  })
}
const rows = () =>
  [...host.querySelectorAll('.sc-row')].map(r =>
    ['.lrow-t', '.lrow-s', '.lrow-v'].map(c => r.querySelector(c)?.textContent).join(' | ')
  )
const press = (text: string) =>
  act(() => [...host.querySelectorAll('button')].find(b => b.textContent?.startsWith(text))?.click())
const parts = () => [...host.querySelectorAll('.sc-part')].map(p => p.querySelector('.sc-head')?.textContent)
const chart = () => host.querySelector('.sc-chart')?.textContent ?? ''

it('goes back to the page it was opened from', () => {
  const back = (at: string) => {
    show({}, at)
    const to = host.querySelector('[data-back]')
    act(() => root?.unmount())
    return [to?.getAttribute('data-back'), to?.getAttribute('aria-label')]
  }
  expect(back('/stats/scale')).toEqual(['/stats', 'Stats'])
  expect(back('/stats/scale?from=home')).toEqual(['/home', 'Home'])
  expect(back('/stats/scale?from=measurements')).toEqual(['/measurements', 'Body measurements'])
})

it('shows every value with its trend and change, and a tap puts one in the big chart', () => {
  const wave = [0, 0.3, -0.2, 0.1, -0.3, 0.2]
  show({
    bodyweight: days(80, ago => {
      const up = wave[ago % 6] ?? 0
      return morning(ago, 80 + ago / 20 + up, { fat: 20 + ago / 40 + up / 3, muscle: 40 + up / 5, ohm: 500 + up * 10 })
    })
  })
  expect(rows().map(r => r.split(' | ')[0])).toEqual(['Weight', 'Body fat', 'Muscle', 'Lean mass', 'BMI', 'Resistance'])
  expect(rows()[0]).toMatch(/^Weight \| −3\.\d kg \| 80\.\d kg$/)
  expect(rows()[1]).toMatch(/^Body fat \| −1\.\d points \| 20\.\d %$/)
  // Muscle is a share of the weight, so it has its kilos beside it.
  expect(rows()[2]).toMatch(/^Muscle \| About the same \| 40 %32\.\d kg$/)
  expect(chart()).toMatch(/^Body fat20\.\d %−1\.\d points since /)
  press('Resistance')
  expect(chart()).toMatch(/^Resistance50\d Ω/)
  expect(host.querySelector('.sc-row[aria-pressed=true]')?.textContent).toContain('Resistance')
  expect(parts()).toEqual([expect.stringMatching(/^Fat−\d.* kg/), expect.stringMatching(/^Everything else.* kg/)])
  expect(host.querySelectorAll('.sc-part [role=img]')).toHaveLength(2)
})

it('two weeks that begin with an odd morning: a level line, and "About the same"', () => {
  show({ bodyweight: days(14, ago => morning(ago, 80, { fat: ago === 13 ? 23.5 : 25 + (ago % 3) * 0.2 })) })
  expect(chart()).toMatch(/^Body fat25\.\d %About the same since /)
  expect(host.querySelector('.sc-chart [role=img]')?.getAttribute('aria-label')).toMatch(/Trend 25\.2 % to 25\.\d %$/)
})

it('claims nothing after a single weigh-in, or after three', () => {
  show({ bodyweight: [morning(0, 80, { fat: 20 })] })
  expect(chart()).toContain('One weigh-in in this time')
  expect(rows()).toHaveLength(4)
  act(() => root?.unmount())
  show({ bodyweight: days(3, ago => morning(ago, 80 + ago, { fat: 20 + ago })) })
  expect(rows().every(r => r.includes('Not enough to tell'))).toBe(true)
})

it('says when nothing was weighed in the range, and keeps the latest', () => {
  show({ bodyweight: days(20, ago => morning(ago + 200, 80, { fat: 20 })) })
  expect(chart()).toMatch(/^Body fat20 %No weigh-in in this time\. The last one was on /)
  press('1Y')
  expect(chart()).toContain('About the same since')
})

it('marks the day from which the values are of our scale, in pounds too', () => {
  const hub = days(20, ago => morning(ago + 20, 176)).map(b => ({ k: 'fat', v: 30, d: b.d, t: b.t }))
  show({
    unit: 'lb',
    bodyComp: Object.fromEntries(hub.map(b => ['b' + b.d, b])),
    bodyweight: days(40, ago => morning(ago, 176, ago < 20 ? { fat: 20, lean: 64 } : undefined))
  })
  expect(chart()).toContain('Your scale')
  expect(chart()).toContain('The fainter line is from: Health Connect')
  // Neither the small line nor what is read aloud joins the two.
  expect(host.querySelector('[aria-label="Trend from 20 % to 20 %"]')).not.toBeNull()
  expect(host.querySelector('.sc-chart [role=img]')?.getAttribute('aria-label')).toContain('Trend 20 % to 20 %')
  expect(host.querySelector('.sc-part [role=img]')?.getAttribute('aria-label')).toMatch(
    /^Fat: .* 35\.3 lb to .* 35\.3 lb$/
  )
  // Ten points less from one formula to the next is no change.
  expect(chart()).toMatch(/^Body fat20 %About the same since /)
  expect(rows().find(r => r.startsWith('Lean'))).toMatch(/^Lean mass \| About the same since .* \| 141\.1 lb$/)
})

it('goes by the weight of its own day for a value from long ago', () => {
  const old = days(20, ago => morning(ago + 400, 100, { fat: 30, muscle: 40 }))
  show({ bodyweight: [...old, ...days(20, ago => morning(ago, 80))] })
  press('All')
  expect(rows().find(r => r.startsWith('Muscle'))).toMatch(/40 %40 kg$/)
  press('3M')
  expect(parts()[0]).toMatch(/^Fat\w+,? \d.*30 kg$/)
})

it('says under fat and the rest that both are estimates, and what a formula makes of lost weight (#628)', () => {
  show({ bodyweight: days(20, ago => morning(ago, 80, { fat: 25 })) })
  const text = host.querySelector('.sc-part')?.parentElement?.textContent
  expect(text).toContain('Fat and the rest are estimates')
  expect(text).toContain('usually counts most of it as fat, whatever it really was')
  expect(text).not.toContain('can’t tell')
  act(() => root?.unmount())
  // Only the resistance is known: no fat, so nothing about it.
  show({ bodyweight: days(20, ago => morning(ago, 80, { ohm: 500 })) })
  expect(rows().some(r => r.startsWith('Resistance'))).toBe(true)
  expect(host.textContent).not.toContain('Fat and the rest')
})

it('without a scale there is nothing on it', () => {
  show({ bodyweight: days(20, ago => morning(ago, 80)) })
  expect(host.querySelector('.sc-chart')).toBeNull()
  expect(host.textContent).toContain('Nothing from a scale yet')
})
