// A workout logged without a connection (issue #101): every set is saved on the phone as it is
// ticked, the app can be closed and opened again meanwhile, and once the server answers the
// workout is there once, with every set. Runs against the whole dev stack, like the food specs.
import { expect, test, type Page, type Request } from '@playwright/test'
import { sendsOf } from '../device.ts'
import { openApp } from '../open-app.ts'
import { rpcPath } from '../rpc.ts'

const PASSWORD = 'correct horse battery staple'
const API = /\/api\//

interface SyncRecord {
  kind: string
  id: string
  version: number
  deleted: boolean
  data: { name?: string; note?: string; entries?: { sets: { done?: boolean; r?: number }[] }[] }
}
async function records(page: Page): Promise<SyncRecord[]> {
  const out: SyncRecord[] = []
  let since = 0
  for (;;) {
    const r = await page.request.get(rpcPath('sync.pull'), { params: { input: JSON.stringify({ since }) } })
    expect(r.ok()).toBe(true)
    const b = ((await r.json()) as { result: { data: { records: SyncRecord[]; cursor: number; more: boolean } } })
      .result.data
    out.push(...b.records)
    since = b.cursor
    if (!b.more) return out.filter(x => !x.deleted)
  }
}

test('a workout logged offline survives a restart and reaches the server once', async ({ page, context, baseURL }) => {
  test.setTimeout(45_000)
  const headers = { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' }
  // the first run makes the owner; a reused database already has one
  const made = await page.request.post('/api/register/password', {
    data: { name: 'Lifter', password: PASSWORD },
    headers
  })
  if (!made.ok())
    expect((await page.request.post('/api/login/password', { data: { password: PASSWORD }, headers })).ok()).toBe(true)
  const name = `Offline ${Date.now()}`
  const id = `e2e-${Date.now()}`
  const put = await page.request.post(rpcPath('sync.push'), {
    headers,
    data: {
      changes: [
        {
          opId: crypto.randomUUID(),
          kind: 'routine',
          id,
          baseVersion: 0,
          at: Date.now(),
          ord: 0,
          data: { id, name, emoji: 'barbell', ex: [{ id: '0025', sets: 2, reps: 8, weight: 60 }] }
        }
      ]
    }
  })
  expect(put.ok()).toBe(true)

  const routine = page.getByText(name).first()
  await openApp(page, '/#/workout', routine)
  await routine.click()
  await expect(page.getByText('0/2 sets')).toBeVisible()

  // In the basement: no network at all for the first set.
  await context.setOffline(true)
  await page.getByRole('textbox', { name: 'Set 1: Reps' }).fill('9')
  await page.getByRole('checkbox', { name: 'Set 1 done' }).click()
  await expect(page.getByText('1/2 sets')).toBeVisible()

  // The app is closed and opened again with the server still out of reach (its own files load, as
  // they do from the phone or the service worker).
  await page.route(API, r => r.abort())
  await context.setOffline(false)
  await openApp(page, '/#/workout', page.getByText('1/2 sets'))
  await expect(page.getByRole('textbox', { name: 'Set 1: Reps' })).toHaveValue('9')
  await page.getByRole('checkbox', { name: 'Set 2 done' }).click()
  // the last set done, the app offers to finish
  await page.getByRole('dialog').getByRole('button', { name: 'Finish workout' }).click()
  await expect(page.getByText('2/2 sets')).toHaveCount(0)

  // History has it before the server does.
  await page.goto('/#/history')
  await expect(page.getByText(name).first()).toBeVisible()
  const mine = async () => (await records(page)).filter(r => r.kind === 'workout' && r.data.name === name)
  expect(await mine()).toHaveLength(0)

  // Back upstairs. What this page sends is watched, not the record's version: that also goes up when another
  // device, one of another test's, moves the workout in the list.
  const pushed: Request[] = []
  page.on('response', r => {
    if (r.ok() && r.url().includes('sync.exchange')) pushed.push(r.request())
  })
  await page.unroute(API)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect.poll(async () => (await mine()).length).toBe(1)
  const sets = async () => (await mine()).map(w => w.data.entries?.[0]?.sets.map(s => [s.done, s.r]))
  const asLogged = [
    [
      [true, 9],
      [true, 8]
    ]
  ]
  expect(await sets()).toEqual(asLogged)
  await expect.poll(() => sendsOf(pushed, name).length).toBe(1)
  // Nothing is sent a second time, also not by another start, and the server still has it once, as it was logged.
  await openApp(page, '/#/history', page.getByText(name).first())
  await page.waitForLoadState('networkidle')
  expect(sendsOf(pushed, name)).toHaveLength(1)
  expect(await sets()).toEqual(asLogged)
})
