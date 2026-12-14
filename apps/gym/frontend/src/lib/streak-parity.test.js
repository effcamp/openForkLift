// The app's streak (lib/streak.js) runs api/coach/core/streak.js, the same code the MCP server's
// coach week reads. These cases pin the rule history and the shared week key.
import { describe, expect, it } from 'vitest'
import { streakInfo } from './streak.js'
import { weekKey, isoOf } from './format.js'
import { weekKeyOf } from '../../../api/coach/core/streak.js'

const day = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return isoOf(d) }

describe('streak: rule history and week key', () => {
  it('honours the rule history (the off-by-one an old copy had)', () => {
    // Generous until 12 Oct, then off. The week of 28 Sep was missed under `generous`, which had a
    // freeze banked after four trained weeks: it stays covered. Judging it by today's `off` broke it.
    const S = {
      weekStart: 1,
      workouts: ['2026-08-31', '2026-09-07', '2026-09-14', '2026-09-21', '2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02'].map(d => ({ d })),
      streakRule: { rule: 'off', since: '2026-10-12', history: [{ rule: 'generous', since: null }] },
    }
    const app = streakInfo(S, '2026-11-05').current
    expect(app).toBe(9)
  })

  it('the shared week key matches lib/format.js on every day of two years, both week starts', () => {
    for (let i = 0; i < 730; i++) {
      const d = day('2025-01-01', i)
      expect(weekKeyOf(d, 1)).toBe(weekKey(d, 1))
      expect(weekKeyOf(d, 0)).toBe(weekKey(d, 0))
    }
  })
})
