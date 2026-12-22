// A browser of one person's, signed in, whose server can be taken away and given back; what the server
// holds, and what that browser's own copy says. For the specs with more than one device.
import { expect, type APIRequestContext, type Browser, type Page } from '@playwright/test'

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
