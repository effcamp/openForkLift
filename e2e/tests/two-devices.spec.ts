// Two devices of one person, each logging while the other cannot be reached: both end up with both
// workouts, each on the server once. Then a sign-out with a workout the server has not seen: it is asked
// about, kept on the device, and back after the next sign-in. Runs against the whole dev stack.
import { expect, test, type Page } from '@playwright/test'
import { PASSWORD, device, makeOwner, onDevice, onServer, put } from '../device.ts'
import { openApp } from '../open-app.ts'

/** Does the routine's one set with this many reps, and finishes. */
async function logWorkout(page: Page, name: string, reps: string) {
  await page.goto('/#/workout')
  await page.getByText(name).first().click()
  await page.getByRole('textbox', { name: 'Set 1: Reps' }).fill(reps)
  await page.getByRole('checkbox', { name: 'Set 1 done' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Finish workout' }).click()
  await page.getByRole('button', { name: 'Nice!' }).click()
}

test('two devices that logged without each other agree, and a sign-out keeps what was not sent', async ({
  browser,
  request,
  baseURL
}) => {
  test.setTimeout(90_000)
  await makeOwner(request, baseURL)
  const a = await device(browser, baseURL)
  const b = await device(browser, baseURL)
  const name = `Both ${Date.now()}`
  const ex = [{ id: '0025', sets: 1, reps: 8, weight: 60 }]
  await put(a.page, baseURL, 'routine', { id: `e2e-${crypto.randomUUID()}`, name, emoji: 'barbell', ex })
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
