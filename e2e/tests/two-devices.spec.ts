// Two devices of one person, each logging while the other cannot be reached: both end up with both
// workouts, each on the server once. Then a sign-out with a workout the server has not seen: it is asked
// about, kept on the device, and back after the next sign-in. Runs against the whole dev stack.
import { expect, test, type Browser, type Page } from '@playwright/test'
import { openApp } from '../open-app.ts'

const PASSWORD = 'correct horse battery staple'
const API = /\/api\//

interface Device {
  page: Page
  offline: () => Promise<void>
  online: () => Promise<void>
}

async function device(browser: Browser, baseURL: string | undefined): Promise<Device> {
  const context = await browser.newContext()
  const page = await context.newPage()
  const headers = { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' }
  const signIn = await page.request.post('/api/login/password', { data: { password: PASSWORD }, headers })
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

async function addRoutine(page: Page, baseURL: string | undefined, name: string) {
  const id = `e2e-${name.replace(/\W/g, '-')}`
  const data = { id, name, emoji: 'barbell', ex: [{ id: '0025', sets: 1, reps: 8, weight: 60 }] }
  const put = await page.request.post('/api/trpc/sync.push', {
    headers: { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' },
    data: {
      changes: [{ opId: crypto.randomUUID(), kind: 'routine', id, baseVersion: 0, at: Date.now(), ord: 0, data }]
    }
  })
  expect(put.ok()).toBe(true)
}

/** Does the routine's one set with this many reps, and finishes. */
async function logWorkout(page: Page, name: string, reps: string) {
  await page.goto('/#/workout')
  await page.getByText(name).first().click()
  await page.getByRole('textbox', { name: 'Set 1: Reps' }).fill(reps)
  await page.getByRole('checkbox', { name: 'Set 1 done' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Finish workout' }).click()
  await page.getByRole('button', { name: 'Nice!' }).click()
}

/** The reps of each workout of this name the server holds. */
async function onServer(page: Page, name: string): Promise<number[]> {
  const reps: number[] = []
  for (let since = 0, more = true; more; ) {
    const r = await page.request.get('/api/trpc/sync.pull', { params: { input: JSON.stringify({ since }) } })
    expect(r.ok()).toBe(true)
    const { data } = (
      (await r.json()) as {
        result: {
          data: {
            cursor: number
            more: boolean
            records: {
              kind: string
              deleted: boolean
              data: { name?: string; entries?: { sets: { r?: number }[] }[] }
            }[]
          }
        }
      }
    ).result
    for (const x of data.records)
      if (x.kind === 'workout' && !x.deleted && x.data.name === name) reps.push(x.data.entries?.[0]?.sets[0]?.r ?? 0)
    since = data.cursor
    more = data.more
  }
  return reps.sort((a, b) => a - b)
}

/** The same, as this device's own copy has it. */
async function onDevice(page: Page, name: string): Promise<number[]> {
  return page.evaluate(n => {
    const S = JSON.parse(localStorage.getItem('gym_state_v1') ?? '{}') as {
      workouts?: { name?: string; entries: { sets: { r: number }[] }[] }[]
    }
    return (S.workouts ?? [])
      .filter(w => w.name === n)
      .map(w => w.entries[0]?.sets[0]?.r ?? 0)
      .sort((a, b) => a - b)
  }, name)
}

test('two devices that logged without each other agree, and a sign-out keeps what was not sent', async ({
  browser,
  request,
  baseURL
}) => {
  test.setTimeout(90_000)
  // the first run makes the owner; a reused database already has one
  await request.post('/api/register/password', {
    data: { name: 'Lifter', password: PASSWORD },
    headers: { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' }
  })
  const a = await device(browser, baseURL)
  const b = await device(browser, baseURL)
  const name = `Both ${Date.now()}`
  await addRoutine(a.page, baseURL, name)
  for (const d of [a, b]) await openApp(d.page, '/#/workout', d.page.getByText(name).first())

  await a.offline()
  await logWorkout(a.page, name, '5')
  await logWorkout(b.page, name, '6')
  await expect.poll(() => onServer(b.page, name)).toEqual([6])
  expect(await onDevice(a.page, name)).toEqual([5])

  await a.online()
  await expect.poll(() => onServer(b.page, name)).toEqual([5, 6])
  await expect.poll(() => onDevice(a.page, name)).toEqual([5, 6])
  await b.page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect.poll(() => onDevice(b.page, name)).toEqual([5, 6])

  // Signing out with a workout the server has not seen.
  await a.offline()
  await logWorkout(a.page, name, '7')
  await a.page.goto('/#/settings/account')
  await a.page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await a.page.getByRole('dialog').getByRole('button', { name: 'Sign out', exact: true }).click()
  await a.page.getByRole('button', { name: 'Sign out anyway' }).click()
  const signIn = a.page.getByRole('button', { name: 'Sign in', exact: true })
  await expect(signIn).toBeVisible()
  expect(await onDevice(a.page, name)).toEqual([])
  expect(await onServer(b.page, name)).toEqual([5, 6])

  await a.online()
  await signIn.click()
  const sheet = a.page.getByRole('dialog', { name: 'Sign in' })
  await sheet.getByRole('textbox', { name: 'Password' }).fill(PASSWORD)
  await sheet.getByRole('button', { name: 'Sign in' }).click()
  await expect.poll(() => onServer(b.page, name)).toEqual([5, 6, 7])
  expect(await onDevice(a.page, name)).toEqual([5, 6, 7])
  for (const d of [a, b]) await d.page.context().close()
})
