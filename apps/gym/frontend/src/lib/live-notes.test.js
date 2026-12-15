// @vitest-environment happy-dom
// Settings > Workout > Live widget (lib/live-notes.ts): what a switch that is on but shows nowhere
// says about itself, and the moment the preview goes to when a switch is flipped. Every note comes
// from the real view of the sample moments as the notification draws them.
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('./mobile.ts', () => ({ MOBILE: true, nativePlatform: async () => 'android' }))
vi.mock('@capacitor/core', () => ({ registerPlugin: () => ({}) }))

const N = await import('./live-notes.ts')
const G = await import('./live-glance.ts')
const LA = await import('./live-activity.ts')

const S = (over = {}) => ({ unit: 'kg', restSec: 90, effort: 'rir', lang: 'en', workouts: [], routines: [], exWeights: {}, ...over })
const glance = fn => { const g = G.normalizeGlance(null); fn?.(g); return g }
const said = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v))

afterEach(() => { LA._resetLiveActivity(); localStorage.clear() })

describe('optionNotes', () => {
  it('says nothing while everything that is on shows', () => {
    expect(said(N.optionNotes(S(), glance()))).toEqual({})
  })

  describe('buttons', () => {
    it('Less weight and More weight take both free places, and the others say so', () => {
      const n = N.optionNotes(S(), glance(x => { x.buttons.adjust = true; x.buttons.pause = true }))
      expect(n.nextEx).toBe('No room on the notification.')
      expect(n.pause).toBe('No room on the notification.')
    })
    it('a switch that is off has no note', () => {
      const n = N.optionNotes(S(), glance(x => { x.buttons.adjust = true; x.buttons.nextEx = false }))
      expect(n.nextEx).toBeNull()
      expect(n.pause).toBeNull()
    })
  })

  describe('chips', () => {
    const three = glance(x => { x.look = 'clean'; x.show.calories = true })
    it('cut for room in the clean look (two extras): no room right now', () => {
      expect(N.optionNotes(S(), three).calories).toBe('No room right now.')
      expect(N.optionNotes(S(), glance(x => { x.show.calories = true })).calories).toBeNull()
    })
  })

  it('strength with its own setup: the set’s switches leave it alone, so they carry no note', () => {
    const g = glance(x => { x.look = 'clean'; x.buttons.adjust = true; x.buttons.pause = true; x.kinds.lift = { d: [], b: ['next'] } })
    const n = N.optionNotes(S(), g)
    expect([n.nextEx, n.pause, n.effort]).toEqual([null, null, null])
  })
})

describe('where the preview goes when a switch is flipped', () => {
  it('a set’s switches go to the strength set', () => {
    for (const k of ['adjust', 'nextEx', 'pause', 'effort', 'record']) {
      expect(N.jumpFor(k, 'rest'), k).toBe('strength')
      expect(N.jumpFor(k, 'done'), k).toBe('strength')
      expect(N.jumpFor(k, 'strength'), k).toBeNull()
    }
  })
  it('a rest’s switches go to the rest', () => {
    for (const k of ['next', 'addRest']) {
      expect(N.jumpFor(k, 'strength'), k).toBe('rest')
      expect(N.jumpFor(k, 'done'), k).toBe('rest')
      expect(N.jumpFor(k, 'rest'), k).toBeNull()
    }
  })
  it('heart rate, calories and the look only leave All done', () => {
    for (const k of ['heart', 'calories', 'look']) {
      expect(N.jumpFor(k, 'done'), k).toBe('strength')
      expect(N.jumpFor(k, 'rest'), k).toBeNull()
      expect(N.jumpFor(k, 'strength'), k).toBeNull()
    }
  })
  it('time since start and the strip stay, and nothing leaves “Your workout”', () => {
    for (const m of ['strength', 'rest', 'done']) { expect(N.jumpFor('elapsed', m)).toBeNull(); expect(N.jumpFor('card', m)).toBeNull() }
    for (const k of ['adjust', 'next', 'heart', 'look', 'elapsed']) expect(N.jumpFor(k, 'live'), k).toBeNull()
  })
})

describe('Per exercise type: where a picked button fits', () => {
  const full = glance(x => { x.kinds.lift = { d: ['effort', 'record', 'partner', 'equip', 'notes'], b: [...G.KIND_BUTTONS.lift] } })
  it('there are three places, Log set included', () => {
    const n = N.kindButtonNotes(S(), full, 'lift')
    expect([n.wDown, n.wUp]).toEqual([null, null])
    for (const k of ['rDown', 'rUp', 'effort', 'next', 'pause', 'warm', 'addSet']) expect(n[k], k).toBe('No room on the notification.')
  })
  it('never lists Log set, which is always there', () => {
    expect('log' in N.kindButtonNotes(S(), full, 'lift')).toBe(false)
  })
})
