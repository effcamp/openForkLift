// A workout already in the history is corrected: its sets change where it is, it keeps its day,
// and there is still only one of it. Then the same workout corrected on two devices that could not
// hear each other: both end with the edit made last, whichever of them was the one without a connection.
// Runs against the whole dev stack.
import { expect, test, type Page } from '@playwright/test'
import { device, makeOwner, onDevice, onServer, put, workoutsOnServer } from '../device.ts'
import { openApp } from '../open-app.ts'

const DAY = '2026-06-10'
const NOON = Date.UTC(2026, 5, 10, 12)

/** A bench press of two sets of 8, logged a while ago. */
async function logged(page: Page, baseURL: string | undefined): Promise<string> {
  const name = `Bench ${Date.now()}`
  const set = { w: 60, r: 8, done: true }
  await put(page, baseURL, 'workout', {
    id: `e2e-${crypto.randomUUID()}`,
    d: DAY,
    start: NOON,
    end: NOON + 40 * 60_000,
    name,
    routineIds: [],
    entries: [{ id: '0025', sets: [set, set] }],
    vol: 960,
    prs: []
  })
  return name
}

/** Opens the workout from the history and corrects the reps of its first set, as far as Save. */
async function edit(page: Page, name: string, reps: string) {
  await page.goto('/#/history')
  await page.getByText(name).first().click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Workout options' }).click()
  await page.getByRole('button', { name: 'Edit workout' }).click()
  await page.getByRole('textbox', { name: 'Set 1: Reps' }).fill(reps)
  await page.getByRole('button', { name: 'Save changes' }).first().click()
  await expect(page.getByText('Workout updated')).toBeVisible()
}

test('a past workout is corrected where it is', async ({ browser, request, baseURL }) => {
  test.setTimeout(60_000)
  await makeOwner(request, baseURL)
  const { page } = await device(browser, baseURL)
  const name = await logged(page, baseURL)
  await openApp(page, '/#/history', page.getByText(name).first())
  await edit(page, name, '11')
  await expect.poll(() => onServer(page, name)).toEqual([11])
  const [w, ...more] = await workoutsOnServer(page, name)
  expect(more).toEqual([])
  expect(w?.data.d).toBe(DAY)
  expect(w?.data.entries?.[0]?.sets.map(s => s.r)).toEqual([11, 8])
  // and after a restart
  await openApp(page, '/#/history', page.getByText(name).first())
  expect(await onDevice(page, name)).toEqual([11])
  await page.context().close()
})

test('the same workout corrected on two devices ends as the last edit on both', async ({
  browser,
  request,
  baseURL
}) => {
  test.setTimeout(90_000)
  await makeOwner(request, baseURL)
  const a = await device(browser, baseURL)
  const b = await device(browser, baseURL)
  const name = await logged(a.page, baseURL)
  for (const d of [a, b]) await openApp(d.page, '/#/history', d.page.getByText(name).first())
  const bothHave = async (reps: number[]) => {
    await expect.poll(() => onDevice(a.page, name)).toEqual(reps)
    // the server first, or the other device has nothing new to read
    await expect.poll(() => onServer(b.page, name)).toEqual(reps)
    await b.page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect.poll(() => onDevice(b.page, name)).toEqual(reps)
    // last, once both have had their say
    expect(await onServer(b.page, name)).toEqual(reps)
  }

  // The one without a connection edits first: its older edit does not come back over the newer one.
  await a.offline()
  await edit(a.page, name, '5')
  await edit(b.page, name, '6')
  await expect.poll(() => onServer(b.page, name)).toEqual([6])
  expect(await onDevice(a.page, name)).toEqual([5])
  await a.online()
  await bothHave([6])

  // It edits last: its edit wins, though the server had the other one long before.
  await a.offline()
  await edit(b.page, name, '9')
  await expect.poll(() => onServer(b.page, name)).toEqual([9])
  await edit(a.page, name, '10')
  expect(await onServer(b.page, name)).toEqual([9])
  await a.online()
  await bothHave([10])
  for (const d of [a, b]) await d.page.context().close()
})
