import { describe, expect, it } from 'vitest'
import { TipQueue } from '@/lib/client/tips'

describe('TipQueue (B11)', () => {
  it('shows one tip at a time, in mount order, skipping closed ones', () => {
    const closed = new Set(['swipe'])
    const q = new TipQueue((id) => closed.has(id))
    let pings = 0
    q.subscribe(() => pings++)
    q.mount('swipe')
    const offRings = q.mount('rings')
    q.mount('photo')
    expect(q.active()).toBe('rings')
    closed.add('rings')
    expect(q.active()).toBe('photo')
    offRings()
    closed.delete('rings')
    expect(q.active()).toBe('photo')
    expect(pings).toBe(4)
  })
  it('a remount does not duplicate and an empty queue shows nothing', () => {
    const q = new TipQueue(() => false)
    expect(q.active()).toBeNull()
    const off = q.mount('a')
    q.mount('a')
    off()
    expect(q.active()).toBeNull()
  })
})
