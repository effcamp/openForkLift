// A browser of one person's, signed in, whose server can be taken away and given back; what the server
// holds, and what that browser's own copy says. For the specs with more than one device.
import { expect, type APIRequestContext, type Browser, type Page, type Request } from '@playwright/test'
import { rpcPath } from './rpc.ts'

export const PASSWORD = 'correct horse battery staple'
const API = /\/api\//

export interface Device {
  page: Page
  offline: () => Promise<void>
  online: () => Promise<void>
}

type Data = {
  name?: string
  d?: string
  note?: string
  entries?: { sets: { w?: number; r?: number; done?: boolean }[] }[]
}
export interface Kept {
  kind: string
  id: string
  deleted: boolean
  data: Data
}

const headersOf = (baseURL: string | undefined) => ({
  ...(baseURL ? { Origin: baseURL } : {}),
  'Sec-Fetch-Site': 'same-origin'
})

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

/** Another device's sync call: what it sends, and every record the server has. */
export async function exchange(page: Page, baseURL?: string, edits: Record<string, unknown>[] = []): Promise<Kept[]> {
  const out: Kept[] = []
  for (let since = 0, more = true; more; ) {
    const r = await page.request.post(rpcPath('sync.exchange'), {
      headers: headersOf(baseURL),
      data: { unit: 'kg', since, edits: since ? [] : edits }
    })
    expect(r.ok()).toBe(true)
    const { data } = (
      (await r.json()) as {
        result: { data: { cursor: number; more: boolean; records: Kept[]; refused: unknown[] } }
      }
    ).result
    expect(data.refused).toEqual([])
    out.push(...data.records)
    since = data.cursor
    more = data.more
  }
  return out
}

/** Puts a new record on the server, as another device would. */
export async function put(
  page: Page,
  baseURL: string | undefined,
  kind: 'routine' | 'workout',
  data: { id: string; [key: string]: unknown }
): Promise<void> {
  const at = Date.now()
  await exchange(page, baseURL, [{ kind, id: data.id, at, ord: 0, movedAt: at, data }])
}

/** The workouts of this name the server holds. */
export const workoutsOnServer = async (page: Page, name: string): Promise<Kept[]> =>
  (await exchange(page)).filter(x => x.kind === 'workout' && !x.deleted && x.data.name === name)

/** An edit as the app sends it (`sync.exchange`): of a record, made at that time. */
interface Sent {
  kind: string
  id: string
  at: number
  data?: Data
}
const editsOf = (r: Request): Sent[] =>
  /sync\.exchange/.test(r.url()) ? ((r.postDataJSON() as { edits?: Sent[] } | null)?.edits ?? []) : []
/** Which edits a request sends. One sent again has the time it had, so it has the same name here. */
export const editIds = (r: Request): string[] => editsOf(r).map(e => `${e.kind}:${e.id}@${e.at}`)

/** This page's edit of the workout of this name in a request, if it has one. */
export const workoutIn = (r: Request, name: string): Sent | undefined =>
  editsOf(r).find(e => e.kind === 'workout' && e.data?.name === name)

/** The requests that sent the workout of this name. */
export const sendsOf = (requests: Request[], name: string): Request[] => requests.filter(r => workoutIn(r, name))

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
