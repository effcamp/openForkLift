import { describe, expect, it } from 'vitest'
import { splitOpenTail } from '@/lib/client/chart'

const p = (y: number, open?: boolean) => ({ y, open })

describe('splitOpenTail', () => {
  it('keeps a fully settled series as is', () => {
    const pts = [p(1), p(2)]
    expect(splitOpenTail(pts)).toEqual({ closed: pts, tail: [] })
  })
  it('joins the open tail to the last settled point', () => {
    const r = splitOpenTail([p(2000), p(2100), p(400, true)])
    expect(r.closed.map((x) => x.y)).toEqual([2000, 2100])
    expect(r.tail.map((x) => x.y)).toEqual([2100, 400])
  })
  it('handles a series that is only today', () => {
    const r = splitOpenTail([p(400, true)])
    expect(r.closed).toEqual([])
    expect(r.tail.map((x) => x.y)).toEqual([400])
  })
  it('only looks at the end of the series', () => {
    const r = splitOpenTail([p(1, true), p(2)])
    expect(r.tail).toEqual([])
  })
})
