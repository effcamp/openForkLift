import { afterEach, describe, expect, it } from 'vitest'
import { _setTransport } from './food-api.ts'
import {
  addToStack,
  compounds,
  createSupplement,
  deleteIntake,
  getStack,
  importDsld,
  intakes,
  removeFromStack,
  searchDsld,
  searchSupplements,
  takeIntake,
  updateStack
} from './supplement-api.ts'

type Call = { path: string; opts?: { method?: string; body?: string; headers?: Record<string, string> } }
function record(answer: unknown = {}) {
  const calls: Call[] = []
  _setTransport(async (path, opts) => {
    calls.push({ path, opts })
    return answer
  })
  return calls
}
afterEach(() => _setTransport(null))

describe('supplement calls', () => {
  it('reads the stack for a day and changes it', async () => {
    const calls = record({ items: [{ id: 's1' }] })
    expect(await getStack('2026-12-14')).toEqual([{ id: 's1' }])
    await addToStack('p1', { schedule: null, favourite: true })
    await updateStack('s1', { countsTowardTotals: false })
    await removeFromStack('s1')
    expect(calls.map(c => [c.opts?.method, c.path])).toEqual([
      [undefined, '/api/nutrition/v1/stack?date=2026-12-14'],
      ['POST', '/api/nutrition/v1/stack'],
      ['PATCH', '/api/nutrition/v1/stack/s1'],
      ['DELETE', '/api/nutrition/v1/stack/s1']
    ])
    expect(JSON.parse(calls[1]!.opts!.body!)).toEqual({ supplementId: 'p1', schedule: null, favourite: true })
  })
  it('takes a dose once per tap, and reads and deletes the history', async () => {
    const calls = record({ intake: { id: 'i1' }, items: [] })
    expect(
      (await takeIntake({ supplementId: 'p1', servings: 1, date: '2026-12-14', scheduledTime: '08:00' }, 'k1')).id
    ).toBe('i1')
    expect(calls[0]!.opts!.headers).toEqual({ 'Idempotency-Key': 'k1' })
    await intakes('2026-12-01', '2026-12-14')
    await deleteIntake('i1')
    expect(calls.map(c => c.path)).toEqual([
      '/api/nutrition/v1/intakes',
      '/api/nutrition/v1/intakes?from=2026-12-01&to=2026-12-14',
      '/api/nutrition/v1/intakes/i1'
    ])
  })
  it('searches the catalogue and the NIH database, and imports a label', async () => {
    const calls = record({ items: [], supplement: { id: 'p9' } })
    await searchSupplements('vitamin d')
    await searchDsld('vitamin d')
    expect((await importDsld('12345')).id).toBe('p9')
    await compounds()
    await createSupplement({
      brand: null,
      name: 'Mag',
      category: 'mineral',
      form: 'tablet',
      servingQuantity: 1,
      servingUnit: 'tablet',
      servingWeightG: null,
      barcode: null,
      ingredients: []
    })
    expect(calls.map(c => [c.opts?.method, c.path])).toEqual([
      [undefined, '/api/nutrition/v1/supplements?q=vitamin%20d&pageSize=20'],
      [undefined, '/api/nutrition/v1/supplements/dsld?q=vitamin%20d'],
      ['POST', '/api/nutrition/v1/supplements/dsld/12345'],
      [undefined, '/api/nutrition/v1/supplements/compounds'],
      ['POST', '/api/nutrition/v1/supplements']
    ])
  })
  it('passes the server code of a dose already taken', async () => {
    _setTransport(async () => {
      throw Object.assign(new Error('x'), { status: 409, data: { error: { code: 'already_taken' } } })
    })
    await expect(
      takeIntake({ supplementId: 'p1', servings: 1, date: '2026-12-14', scheduledTime: '08:00' })
    ).rejects.toMatchObject({ status: 409, code: 'already_taken' })
  })
})
