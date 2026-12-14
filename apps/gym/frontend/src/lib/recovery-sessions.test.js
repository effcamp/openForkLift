import { describe, it, expect } from 'vitest'
import { readRecovery, recoverySessionsOf, recoveryOn, recoveryDays, withRecovery, recoveryLine, recoveryTotals } from './recovery-sessions.js'

describe('recovery sessions', () => {
  it('reads a session back and refuses a broken one', () => {
    expect(readRecovery({ d: '2026-11-01', kind: 'sauna', min: '20.4', note: ' hot ' })).toEqual({ d: '2026-11-01', kind: 'sauna', min: 20, note: 'hot' })
    expect(readRecovery({ d: '2026-11-01', kind: 'lava', min: 5 }).kind).toBe('other')
    expect(readRecovery({ d: '2026-11-01', kind: 'sauna', min: 0 })).toBeNull()
    expect(readRecovery({ d: 'nope', min: 5 })).toBeNull()
    expect(readRecovery({ _ts: 3 })).toBeNull()
    expect(readRecovery({ d: '2026-11-01', min: 5000 }).min).toBe(600)
  })
  it('lists newest first and finds a day', () => {
    let m = withRecovery({}, 'a', { d: '2026-11-01', kind: 'sauna', min: 15 }, 1)
    m = withRecovery(m, 'b', { d: '2026-11-03', kind: 'cold', min: 3 }, 2)
    m = withRecovery(m, 'c', { d: '2026-11-01', kind: 'massage', min: 45 }, 3)
    const S = { recoverySessions: m }
    expect(recoverySessionsOf(S).map(r => r.id)).toEqual(['b', 'c', 'a'])
    expect(recoveryOn(S, '2026-11-01').map(r => r.kind)).toEqual(['massage', 'sauna'])
    expect([...recoveryDays(S)].sort()).toEqual(['2026-11-01', '2026-11-03'])
    expect(recoveryTotals(S, '2026-11-01', '2026-11-02')).toEqual({ sauna: 15, massage: 45 })
  })
  it('a removal is a stamped empty entry, so it syncs', () => {
    const m = withRecovery({ a: { d: '2026-11-01', kind: 'sauna', min: 15, _ts: 1 } }, 'a', null, 9)
    expect(m.a).toEqual({ _ts: 9 })
    expect(recoverySessionsOf({ recoverySessions: m })).toEqual([])
  })
  it('reads as a line', () => {
    expect(recoveryLine({ kind: 'cold', min: 3 }, (s, n) => s.replace('{0}', n))).toBe('Ice bath · 3 min')
  })
})

