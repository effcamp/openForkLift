// A browser of one person's, signed in, whose server can be taken away and given back; what the server
// holds, and what that browser's own copy says. For the specs with more than one device.
import { expect, type APIRequestContext, type Browser, type Page, type Request } from '@playwright/test'

export const PASSWORD = 'correct horse battery staple'
const API = /\/api\//

export interface Device {
  page: Page
  offline: () => Promise<void>
  online: () => Promise<void>
}

type Data = { name?: string; d?: string; note?: string; entries?: { sets: { w?: number; r?: number }[] }[] }
export interface Kept {
  kind: string
  id: string
  version: number
  deleted: boolean
  data: Data
}

const headersOf = (baseURL: string | undefined) => ({ Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' })

/** The first run makes the owner; a reused database already has one. */
export async function makeOwner(request: APIRequestContext, baseURL: string | undefined): Promise<void> {
  await request.post('/api/register/password', {
    data: { name: 'Lifter', password: PASSWORD },
    headers: headersOf(baseURL)
  })
}

export async function device(browser: Browser, baseURL: string | undefined): Promise<Device> {
  const context = await browser.newContext()
  const page = await context.newPage()
  const signIn = await page.request.post('/api/login/password', {
    data: { password: PASSWORD },
    headers: headersOf(baseURL)
  })
  expect(signIn.ok()).toBe(true)
  return {
    page,
    offline: async () => {
      await page.route(API, r => r.abort())
    },
    online: async () => {
      await page.unroute(API)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
    }
  }
}

/** Puts a new record on the server, as another device would. */
export async function put(
  page: Page,
  baseURL: string | undefined,
  kind: 'routine' | 'workout',
  data: { id: string; [key: string]: unknown }
): Promise<void> {
  const r = await page.request.post('/api/trpc/sync.push', {
    headers: headersOf(baseURL),
    data: {
      changes: [{ opId: crypto.randomUUID(), kind, id: data.id, baseVersion: 0, at: Date.now(), ord: 0, data }]
    }
  })
  expect(r.ok()).toBe(true)
}

/** The workouts of this name the server holds. */
export async function workoutsOnServer(page: Page, name: string): Promise<Kept[]> {
  const out: Kept[] = []
  for (let since = 0, more = true; more; ) {
    const r = await page.request.get('/api/trpc/sync.pull', { params: { input: JSON.stringify({ since }) } })
    expect(r.ok()).toBe(true)
    const { data } = ((await r.json()) as { result: { data: { cursor: number; more: boolean; records: Kept[] } } })
      .result
    out.push(...data.records.filter(x => x.kind === 'workout' && !x.deleted && x.data.name === name))
    since = data.cursor
    more = data.more
  }
  return out
}

interface Sent {
  opId: string
  kind: string
  ord?: number | null
  data?: Data
}
const changesOf = (r: Request): Sent[] =>
  /sync\.push/.test(r.url()) ? ((r.postDataJSON() as { changes?: Sent[] } | null)?.changes ?? []) : []
export const opIds = (r: Request): string[] => changesOf(r).map(c => c.opId)

/** This page's change of the workout of this name in a push, if it has one. */
export const workoutIn = (r: Request, name: string): Sent | undefined =>
  changesOf(r).find(c => c.kind === 'workout' && c.data?.name === name)

/** The pushes that sent the workout of this name, without the ones that only gave it another place in the list: when
 *  two devices log at once, both workouts get the same place, and whichever device sees that first moves one of them.
 *  The other device can be another test's. Sent again at the place it had, it counts. */
export function sendsOf(pushes: Request[], name: string): Request[] {
  const sent = pushes.filter(r => workoutIn(r, name))
  const place = (r: Request | undefined) => r && workoutIn(r, name)?.ord
  return sent.filter((r, i) => i === 0 || place(r) === place(sent[i - 1]))
}

const firstReps = (list: Data[]) => list.map(w => w.entries?.[0]?.sets[0]?.r ?? 0).sort((a, b) => a - b)

/** The reps of the first set of each workout of this name, on the server. */
export const onServer = async (page: Page, name: string): Promise<number[]> =>
  firstReps((await workoutsOnServer(page, name)).map(w => w.data))

/** The same, as this device's own copy has it. */
export const onDevice = async (page: Page, name: string): Promise<number[]> =>
  firstReps(
    await page.evaluate(n => {
      const S = (JSON.parse(localStorage.getItem('forklift.save') ?? '{}') as { S?: { workouts?: Data[] } }).S ?? {}
      return (S.workouts ?? []).filter(w => w.name === n)
    }, name)
  )

/** The weight this device has for the first lift with one in the routine of this name, and its unit. The account's unit
 *  is another spec's to switch, so a test that reads a weight off the screen asks here. */
export const weightOf = (page: Page, name: string): Promise<{ weight?: number; unit: string }> =>
  page.evaluate(n => {
    type Copy = { unit?: string; routines?: { name: string; ex: { weight?: number }[] }[] }
    const S = (JSON.parse(localStorage.getItem('forklift.save') ?? '{}') as { S?: Copy }).S ?? {}
    const weight = S.routines?.find(r => r.name === n)?.ex.find(e => e.weight)?.weight
    return { weight, unit: S.unit ?? 'kg' }
  }, name)
