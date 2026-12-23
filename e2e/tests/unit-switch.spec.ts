// Kilograms and pounds: the server switches, so it takes a connection (#502). What a device without one changed
// meanwhile ends in the new unit too, converted once, and an edit made on either is kept, the last one winning (#442).
// Runs against the whole dev stack. The profile is in kilograms again at the end.
import { expect, test, type Page } from '@playwright/test'
import { device, makeOwner, put, workoutIn, workoutsOnServer, type Device } from '../device.ts'
import { openApp } from '../open-app.ts'
import { rpcPath } from '../rpc.ts'

const NOON = Date.UTC(2026, 5, 10, 12)

/** A bench press of one set of 8 with 60 (in the unit of the profile), logged a while ago. */
async function logged(page: Page, baseURL: string | undefined, name: string) {
  await put(page, baseURL, 'workout', {
    id: `e2e-${crypto.randomUUID()}`,
    d: '2026-06-10',
    start: NOON,
    end: NOON + 40 * 60_000,
    name,
    routineIds: [],
    entries: [{ id: '0025', sets: [{ w: 60, r: 8, done: true }] }],
    vol: 480,
    prs: []
  })
}

async function find(page: Page, name: string) {
  await expect(async () => {
    await page.mouse.wheel(0, 20_000)
    await expect(page.getByText(name).first()).toBeVisible({ timeout: 500 })
  }).toPass()
}

async function edit(page: Page, name: string, reps: number) {
  await page.goto('/#/history')
  await find(page, name)
  await page.getByText(name).first().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Workout options' }).click()
  await page.getByRole('button', { name: 'Edit workout' }).click()
  await page.getByRole('textbox', { name: 'Set 1: Reps' }).fill(String(reps))
  await page.getByRole('button', { name: 'Save changes' }).first().click()
  await expect(page.getByText('Workout updated')).toBeVisible()
}

async function ask(page: Page, unit: 'kg' | 'lb') {
  await page.goto('/#/settings/units')
  await expect(page.getByText('Weight unit')).toBeVisible()
  // the profile of a run that was cut short
  if ((await unitOf(page)) === unit) return
  await page.getByRole('button', { name: unit, exact: true }).first().click()
  await page.getByRole('button', { name: 'Convert the numbers' }).click()
}
async function switchTo(page: Page, unit: 'kg' | 'lb') {
  await ask(page, unit)
  await expect.poll(() => unitOf(page)).toBe(unit)
}

type Copy = { unit?: string; workouts?: { name?: string; entries: { sets: { w: number; r: number }[] }[] }[] }
const copyOf = (page: Page) =>
  page.evaluate(
    () => (JSON.parse(localStorage.getItem('forklift.save') ?? '{}') as { S?: unknown }).S ?? {}
  ) as Promise<Copy>
const unitOf = async (page: Page) => (await copyOf(page)).unit ?? 'kg'

/** The unit the server has; it holds none for a profile that never chose one. */
async function unitThere(page: Page) {
  const r = await page.request.get(rpcPath('sync.pull'), { params: { input: JSON.stringify({ since: 0 }) } })
  const { result } = (await r.json()) as { result: { data: { records: { id: string; data: unknown }[] } } }
  return result.data.records.find(x => x.id === 'unit')?.data ?? 'kg'
}

/** The weight and the reps of this workout's set: in this device's copy, and on the server. */
async function here(page: Page, name: string) {
  const set = (await copyOf(page)).workouts?.find(w => w.name === name)?.entries[0]?.sets[0]
  return [set?.w, set?.r]
}
async function there(page: Page, name: string) {
  const set = (await workoutsOnServer(page, name))[0]?.data.entries?.[0]?.sets[0]
  return [set?.w, set?.r]
}

/** Both devices and the server come to this, and stay there once both have had their say. */
async function allHave(devices: Device[], unit: string, name: string, set: [number, number]) {
  const seen = () =>
    Promise.all(
      devices.map(async ({ page }) => {
        await page.evaluate(() => window.dispatchEvent(new Event('online')))
        return [await unitOf(page), ...(await here(page, name)), ...(await there(page, name))]
      })
    )
  const all = devices.map(() => [unit, ...set, ...set])
  await expect.poll(seen, { timeout: 15_000 }).toEqual(all)
  await devices[0]?.page.waitForTimeout(1500)
  expect(await seen()).toEqual(all)
}

test('a unit switch and what the other device changed meanwhile', async ({ browser, request, baseURL }) => {
  test.setTimeout(150_000)
  await makeOwner(request, baseURL)
  const a = await device(browser, baseURL)
  const b = await device(browser, baseURL)
  await openApp(a.page, '/#/settings/units', a.page.getByText('Weight unit'))
  await expect.poll(() => a.page.evaluate(() => !!localStorage.getItem('forklift.save'))).toBe(true)
  await switchTo(a.page, 'kg')
  await expect.poll(() => unitThere(a.page)).toBe('kg')
  const [bench, other] = [`Bench ${Date.now()}`, `Press ${Date.now()}`]
  await logged(a.page, baseURL, bench)
  await logged(a.page, baseURL, other)
  for (const d of [a, b]) {
    await openApp(d.page, '/#/history', d.page.getByRole('heading', { name: 'History' }))
    await find(d.page, bench)
  }

  // Without a connection it says so, and nothing is switched, also not once there is one again.
  await a.offline()
  await edit(b.page, bench, 5)
  await expect.poll(() => there(b.page, bench)).toEqual([60, 5])
  await ask(a.page, 'lb')
  await expect(a.page.getByText('Switching kg and lb needs a connection')).toBeVisible()
  await a.online()
  await allHave([a, b], 'kg', bench, [60, 5])

  // With one, it is switched for both.
  await switchTo(a.page, 'lb')
  await allHave([a, b], 'lb', bench, [132.5, 5])
  await allHave([a, b], 'lb', other, [132.5, 8])

  // Changed there, then here while another change waits, then switched there, then something else here.
  await a.offline()
  const notSent = a.page.waitForEvent('requestfailed', r => !!workoutIn(r, other))
  await edit(a.page, other, 3)
  await notSent
  await edit(b.page, bench, 4)
  await expect.poll(() => there(b.page, bench)).toEqual([132.5, 4])
  await edit(a.page, bench, 12)
  await switchTo(b.page, 'kg')
  await expect.poll(() => there(b.page, bench)).toEqual([60, 4])
  await edit(a.page, other, 7)
  await a.online()
  await allHave([a, b], 'kg', bench, [60, 12])
  await allHave([a, b], 'kg', other, [60, 7])
  for (const d of [a, b]) await d.page.context().close()
})
