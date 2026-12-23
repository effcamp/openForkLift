// @vitest-environment happy-dom
// Settings → Your scale and the card, drawn from the store: what each state says and which button it
// offers. What the store does with the phone is store/useScale.test.ts.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const m = vi.hoisted(() => ({
  S: {} as Record<string, unknown>,
  user: null as { id: string } | null,
  food: undefined as unknown,
  asked: [] as string[],
  copied: '',
  details: null as string | null,
  there: false
}))
vi.mock('../store/useStore.ts', () => ({
  useStore: (f: (s: unknown) => unknown) => f({ S: m.S, user: m.user, ready: true })
}))
vi.mock('../store/useUI.ts', () => ({
  useUI: (f: (s: unknown) => unknown) => f({ toast: (x: string) => m.asked.push('toast ' + x) })
}))
vi.mock('@tanstack/react-query', () => ({
  useQuery: (o: { enabled: boolean }) => ({ data: o.enabled ? { settings: { profile: m.food } } : undefined })
}))
vi.mock('../lib/food-queries.ts', () => ({ userQuery: () => ({}) }))
vi.mock('../components/StrengthLevel.tsx', () => ({ aboutYouSheet: () => m.asked.push('about you') }))
vi.mock('react-router-dom', () => ({ useNavigate: () => (to: string) => m.asked.push(to) }))
vi.mock('../lib/app-settings.ts', () => ({ openAppSettings: async () => m.asked.push('app settings') }))
vi.mock('../lib/clipboard.ts', () => ({
  copyText: async (x: string) => {
    m.copied = x
    return true
  }
}))
vi.mock('../lib/openscale.ts', () => ({ openScaleStatus: async () => ({ there: m.there, permission: 'ask' }) }))
vi.mock('../lib/weigh-in-place.ts', () => ({ weighInPlace: async () => ({}) }))
vi.mock('../sheets.tsx', () => ({ openScaleSheet: () => m.asked.push('openScale') }))
vi.mock('../store/useScale.ts', async real => ({
  ...(await real<typeof Store>()),
  loadScale: async () => {},
  refreshScale: async () => {},
  endSearch: async () => m.asked.push('end search'),
  allowScale: async () => m.asked.push('allow'),
  enableBluetooth: async () => m.asked.push('bluetooth'),
  searchScale: async () => m.asked.push('search'),
  turnScale: async (on: boolean) => m.asked.push('turn ' + on),
  chooseScale: async (s: { address: string }) => m.asked.push('choose ' + s.address),
  forgetScale: async () => m.asked.push('forget'),
  setScaleDisplay: async (u: string) => m.asked.push('display ' + u),
  scaleDetails: async () => m.details,
  keepReading: () => m.asked.push('keep'),
  leaveReading: () => m.asked.push('leave')
}))

import type * as Store from '../store/useScale.ts'
import { useScale, type ShownReading } from '../store/useScale.ts'
import ScaleCard from '../components/ScaleCard.tsx'
import ScaleSettings from './ScaleSettings.tsx'

const MINE = { address: '00:11:22:33:44:55', name: 'QN-Scale', kind: 'qn' }
const BODY = { fat: 20.04, water: 58.5, muscle: 43.2, bone: 4.25, lean: 64, bmi: 24.69, bmr: 1732.5 }
const READING: ShownReading = {
  kg: 85.35,
  ohm: 435,
  body: BODY,
  mine: true,
  at: Date.now(),
  fate: 'tryout',
  before: null
}
const FULL = { unit: 'kg', sex: 'male', birthYear: 1990, heightCm: 180 }

let host: HTMLElement
let root: Root
const page = () => act(async () => root.render(<ScaleSettings />))
const card = () => act(async () => root.render(<ScaleCard />))
const press = (words: string) =>
  act(async () => {
    const b = [...host.querySelectorAll('button')].find(x => x.textContent.includes(words))
    expect(b, words).toBeDefined()
    b?.click()
  })
const text = () => host.textContent
beforeEach(() => {
  Object.assign(m, { S: { ...FULL }, user: null, food: undefined, asked: [], copied: '', details: null, there: false })
  useScale.setState({ ...useScale.getInitialState(), supported: true, permission: 'granted' }, true)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('the page', () => {
  it('is only the switch while it is off', async () => {
    await page()
    expect(text()).toContain('saves nothing')
    expect(host.querySelectorAll('.lrow')).toHaveLength(1)
    await act(async () => host.querySelector<HTMLElement>('[role=switch]')?.click())
    expect(m.asked).toEqual(['turn true'])
  })

  it('helps with the permission, by asking or in the phone settings', async () => {
    useScale.setState({ on: true, permission: 'ask' })
    await page()
    expect(text()).not.toContain('Find your scale')
    await press('Allow')
    await act(async () => useScale.setState({ permission: 'blocked' }))
    await press('Open settings')
    expect(m.asked).toEqual(['allow', 'app settings'])
  })

  it('helps with Bluetooth', async () => {
    useScale.setState({ on: true, bluetooth: false })
    await page()
    expect(text()).not.toContain('Find your scale')
    await press('Turn on')
    await act(async () => useScale.setState({ bluetooth: true }))
    expect(m.asked).toEqual(['bluetooth', 'search'])
  })

  it('searches, offers what it found, and says so when there was nothing', async () => {
    useScale.setState({ on: true, where: 'searching' })
    await page()
    expect(text()).toContain('Step on the scale to wake it')
    expect(m.asked.splice(0)).toEqual(['search']) // by itself
    await act(async () => useScale.setState({ found: [MINE] }))
    await press('QN-Scale')
    await act(async () => useScale.setState({ found: [], where: 'off', searched: true }))
    expect(text()).toContain('No scale found')
    await press('Search again')
    expect(m.asked).toEqual(['choose ' + MINE.address, 'search'])
    await act(async () => root.render(null))
    expect(m.asked.at(-1)).toBe('end search')
  })

  it('shows the scale, and forgets it', async () => {
    useScale.setState({ on: true, scale: MINE, where: 'listening' })
    await page()
    expect(text()).toContain('Waiting for someone to step on it')
    await press('Forget')
    expect(m.asked).toEqual(['forget'])
  })

  it("has the scale's own display, apart from the app's unit", async () => {
    m.S.unit = 'lb'
    useScale.setState({ on: true, scale: MINE })
    await page()
    expect(text()).toContain('ForkLift tells the scale this each time it connects.')
    const pressed = () => host.querySelector('.seg [aria-pressed=true]')?.textContent
    expect(pressed()).toBe('kg')
    await press('lb')
    expect(m.asked).toEqual(['display lb'])
    await act(async () => useScale.setState({ display: 'lb' }))
    expect(pressed()).toBe('lb')
  })

  it('pauses during a workout', async () => {
    m.S.active = {}
    useScale.setState({ on: true })
    await page()
    expect(text()).toContain('Paused while your workout runs')
    expect(text()).not.toContain('Find your scale')
  })

  it('copies the details, once there are any', async () => {
    useScale.setState({ on: true, scale: MINE })
    await page()
    expect(text()).toContain('They contain weights')
    await press('Copy details')
    expect(m.asked[0]).toContain('Nothing to copy yet')
    m.details = 'line'
    await press('Copy details')
    expect(m.copied).toBe('line')
  })

  it('leads to where height, year and sex are filled in', async () => {
    m.S = { unit: 'kg' }
    useScale.setState({ on: true, scale: MINE })
    await page()
    await press('Fill in your height')
    m.user = { id: 'u' }
    await page()
    await press('Fill in your height')
    expect(m.asked).toEqual(['about you', '/food/targets/setup'])
    // What the food setup knows counts.
    m.food = { sex: 'other', calcAs: 'female', birthYear: 1990, heightCm: 165 }
    await page()
    expect(text()).not.toContain('Fill in your height')
  })
})

describe('once weigh-ins are saved', () => {
  const saving = 'yes' as const
  const asked: ShownReading = {
    kg: 60,
    ohm: 0,
    mine: false,
    at: 0,
    fate: 'asked',
    before: { d: '2026-01-02', kg: 80.04 }
  }

  it('says so, and offers openScale’s history where openScale is', async () => {
    useScale.setState({ saving })
    await page()
    expect(text()).toContain('is saved by itself')
    expect(text()).not.toContain('openScale')
    await act(async () => root.render(null))
    m.there = true
    await page()
    await press('Bring in openScale')
    expect(m.asked).toContain('openScale')
  })

  it('asks whose it is, on the card and on the page', async () => {
    useScale.setState({ on: true, scale: MINE, saving, card: { is: 'reading', reading: asked }, last: asked })
    await card()
    expect(host.querySelector('[role=status]')?.textContent).toBe('On the scale: 60.0 kg. Is this you?')
    expect(text()).toContain('Far from your last weigh-in, 80.0 kg on')
    expect(text()).not.toContain('Try-out')
    await press('No')
    await page()
    await press('Yes, save it')
    expect(m.asked.filter(x => x === 'keep' || x === 'leave')).toEqual(['leave', 'keep'])
  })

  it('has an Undo beside Saved, and a way back from it', async () => {
    const show = (fate: ShownReading['fate']) => {
      useScale.setState({ on: true, scale: MINE, saving, card: { is: 'reading', reading: { ...READING, fate } } })
      return card()
    }
    await show('saved')
    expect(host.querySelector('.scale-fate')?.textContent).toBe('SavedUndo')
    await press('Undo')
    await show('left')
    await press('Save it')
    await show('failed')
    await press('Try again')
    expect(m.asked).toEqual(['leave', 'keep', 'keep'])
  })
})

describe('the card', () => {
  const values = (): Record<string, string> => {
    const out: Record<string, string> = {}
    for (const v of host.querySelectorAll('.scale-val')) {
      const [label, value] = v.children
      out[label?.textContent ?? ''] = value?.textContent ?? ''
    }
    return out
  }

  it('is not there without a weigh-in', async () => {
    await card()
    expect(host.querySelector('#scale-card')).toBeNull()
  })

  it('counts quietly and reads out only the result', async () => {
    useScale.setState({ on: true, scale: MINE, card: { is: 'counting', kg: 80 } })
    await card()
    expect(text()).toContain('80.0 kg')
    expect(host.querySelector('[role=status]')?.textContent).toBe('')
    await act(async () => useScale.setState({ card: { is: 'reading', reading: READING } }))
    expect(host.querySelector('[role=status]')?.textContent).toBe('On the scale: 85.35 kg')
    expect(values()).toEqual({
      'Body fat': '20.0 %',
      'Body water': '58.5 %',
      Muscle: '43.2 %',
      'Bone mass': '4.3 kg',
      'Lean mass': '64.0 kg',
      BMI: '24.7',
      'Resting energy': '1,733 kcal',
      Resistance: '435 Ω'
    })
    expect(text()).toContain('Try-out: nothing is saved')
    // What a problem report notes of a tap is the button's name, never the weight.
    expect(host.querySelector('.scale-shut')?.getAttribute('aria-label')).toBe('Close')
    expect(host.querySelector('.scale-fate')).toBeNull()
    await press('85.35')
    expect(useScale.getState().card).toBeNull()
  })

  it('speaks pounds', async () => {
    m.S.unit = 'lb'
    useScale.setState({ on: true, scale: MINE, card: { is: 'reading', reading: READING } })
    await card()
    expect(text()).toContain('188.2 lb')
    expect(values()['Bone mass']).toBe('9.4 lb')
  })

  it('says why there is only a weight', async () => {
    const show = (r: Omit<ShownReading, 'fate' | 'before'>) => {
      const reading: ShownReading = { ...r, fate: 'tryout', before: null }
      useScale.setState({ on: true, scale: MINE, card: { is: 'reading', reading } })
      return card()
    }
    await show({ kg: 60, ohm: 0, mine: false, at: 0 })
    expect(text()).toContain('Far from your last weigh-in')
    expect(values()).toEqual({})
    await show({ kg: 85, ohm: 0, body: { bmi: 24 }, mine: true, at: 0 })
    expect(text()).toContain('no resistance')
    await show({ kg: 85, ohm: 500, mine: true, at: 0 })
    expect(text()).toContain('Step on again')
    m.S = { unit: 'kg', birthYear: 1990 }
    await show({ kg: 85, ohm: 500, mine: true, at: 0 })
    expect(text()).toContain('fill in your height and your sex.')
  })

  it('never lies over a running workout', async () => {
    m.S.active = {}
    useScale.setState({ on: true, scale: MINE, card: { is: 'reading', reading: READING } })
    await card()
    expect(host.querySelector('#scale-card')).toBeNull()
  })
})
