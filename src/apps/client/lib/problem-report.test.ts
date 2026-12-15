// What a problem report holds, and that one which cannot be sent is kept (lib/problem-report.ts).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mutate = vi.hoisted(() => vi.fn<(r: { id: string; screenshot?: unknown }) => Promise<unknown>>())
vi.mock('./trpc.ts', () => ({ trpcClient: { reports: { send: { mutate } } } }))
const { buildReport, routeNow, sendWaiting, submitReport, waitingReports } = await import('./problem-report.ts')

// The few calls of IndexedDB the queue makes, over a Map.
const rows = new Map<string, unknown>()
function fakeIdb() {
  const later = (o: EventTarget, type: string) => void setTimeout(() => o.dispatchEvent(new Event(type)))
  const request = (result: unknown) => Object.assign(new EventTarget(), { result, error: null })
  const objectStore = () => ({
    put: (r: { id: string }) => request(rows.set(r.id, structuredClone(r)) && r.id),
    delete: (id: string) => request(void rows.delete(id)),
    getAll: () => request([...rows.values()])
  })
  const db = {
    close() {},
    transaction: () => {
      const tx = Object.assign(new EventTarget(), { objectStore, error: null })
      later(tx, 'complete')
      return tx
    }
  }
  return {
    open: () => {
      const r = request(db)
      later(r, 'success')
      return r
    }
  }
}
beforeEach(() => {
  rows.clear()
  mutate.mockReset().mockResolvedValue({ ok: true })
  vi.stubGlobal('indexedDB', fakeIdb())
})
afterEach(() => vi.unstubAllGlobals())

const moment = { at: Date.UTC(2026, 11, 15, 12, 0, 5), route: '/food', trail: ['a line'], screenshot: 'aGk=' }
const report = (id: string) => buildReport(moment, { Phone: 'x at https://gym.example.com/' }, ' It broke ', id)
const refusal = (status?: number) => Object.assign(new Error('no'), { status })

it('holds the note, the screen and scrubbed facts, and no empty parts', () => {
  expect(report('r1')).toMatchObject({
    note: 'It broke',
    route: '/food',
    info: { Phone: 'x at <server>/' },
    screenshot: { data: 'aGk=' }
  })
  expect(report('r1').when).toMatch(/^2026-12-1\d \d\d:\d\d:05 \(.+\)$/)
  const bare = buildReport({ ...moment, screenshot: null }, {}, '  ', 'r2')
  expect(bare).not.toHaveProperty('note')
  expect(bare).not.toHaveProperty('screenshot')
})

it('reads the screen from the address', () => {
  expect(routeNow('#/food/add?q=peanut&date=2026-12-15')).toBe('/food/add?q&date')
  expect(routeNow('')).toBe('/')
})

it('is sent and forgotten', async () => {
  expect(await submitReport(report('r1'))).toBe('sent')
  expect(mutate).toHaveBeenCalledTimes(1)
  expect(await waitingReports()).toEqual([])
})

it('waits while the server is away, and goes later', async () => {
  mutate.mockRejectedValue(refusal())
  expect(await submitReport(report('r1'))).toBe('waiting')
  expect(await submitReport(report('r2'))).toBe('waiting')
  mutate.mockReset().mockResolvedValue({ ok: true })
  await sendWaiting()
  expect(mutate.mock.calls.map(c => c[0].id).toSorted()).toEqual(['r1', 'r2'])
  expect(await waitingReports()).toEqual([])
})

it('too large goes again without its picture; refused for what it is, it is dropped and said', async () => {
  mutate.mockRejectedValueOnce(refusal(413))
  expect(await submitReport(report('r1'))).toBe('waiting')
  await sendWaiting()
  expect(mutate.mock.calls[1]?.[0]).not.toHaveProperty('screenshot')
  mutate.mockRejectedValueOnce(refusal(400))
  await expect(submitReport(report('r2'))).rejects.toThrow('refused')
  expect(await waitingReports()).toEqual([])
})
