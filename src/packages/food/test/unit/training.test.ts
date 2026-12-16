import { describe, expect, it } from 'vitest'
import { sessionKcal } from '@forklift/contract/food/targets'
import { e1rm, liftTrends, strengthVerdict, type WorkoutLike } from '@/lib/training'

describe('training maths', () => {
  it('estimates a one-rep max like openGym and refuses high reps', () => {
    expect(e1rm(100, 1)).toBe(100)
    expect(e1rm(100, 5)).toBeCloseTo(116.67, 1)
    expect(e1rm(100, 13)).toBeNull()
    expect(e1rm(0, 5)).toBeNull()
  })

  it('puts a rough cost on a session, capped and never for a few minutes', () => {
    expect(sessionKcal(60, 80)).toBe(400)
    expect(sessionKcal(5, 80)).toBeNull()
    expect(sessionKcal(60, null)).toBeNull()
    expect(sessionKcal(600, 80)).toBe(1200) // three hours at most
  })

  it('compares the last two weeks with the three before, lifts trained in both only', () => {
    const lift = (id: string, e: number) => ({ id, key: 'bench', name: null, e1rm: e })
    const ws: WorkoutLike[] = [
      { d: '2026-10-01', lifts: [lift('a', 100), lift('b', 80)] },
      { d: '2026-10-08', lifts: [lift('a', 102)] },
      { d: '2026-10-25', lifts: [lift('a', 97), lift('c', 50)] },
      { d: '2026-10-29', lifts: [lift('a', 98)] },
      { d: '2026-08-01', lifts: [lift('b', 200)] },
    ]
    const t = liftTrends(ws, '2026-10-31')
    expect(t).toHaveLength(1)
    expect(t[0]).toMatchObject({ id: 'a', before: 102, now: 98, pct: -3.9 })
    expect(strengthVerdict(t)).toBe('slipping')
    expect(strengthVerdict([{ ...t[0], pct: 1 }])).toBe('holding')
    expect(strengthVerdict([{ ...t[0], pct: 4 }])).toBe('climbing')
    expect(strengthVerdict([])).toBeNull()
  })
})
