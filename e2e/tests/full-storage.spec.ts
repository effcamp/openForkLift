// A browser without room for the save (#502): the app stops with a screen that says what to do, what was logged last still
// gets to the server behind it, and it goes on once there is room. Runs against the whole dev stack.
import { expect, test } from '@playwright/test'
import { device, makeOwner, onDevice, onServer, put } from '../device.ts'
import { openApp } from '../open-app.ts'

test('a browser with no room left stops, says so, and goes on once there is some', async ({
  browser,
  request,
  baseURL
}) => {
  test.setTimeout(60_000)
  await makeOwner(request, baseURL)
  const { page } = await device(browser, baseURL)
  const name = `Full ${crypto.randomUUID().slice(0, 8)}`
  // One no other spec trains: what they suggest next goes by the history.
  const ex = [{ id: '0085', sets: 2, reps: 8, weight: 60 }]
  await put(page, baseURL, 'routine', { id: `e2e-${crypto.randomUUID()}`, name, emoji: 'barbell', ex })
  const routine = page.getByText(name).first()
  await openApp(page, '/#/workout', routine)
  await routine.click()
  await page.getByRole('checkbox', { name: 'Set 1 done' }).click()
  await page.getByRole('checkbox', { name: 'Set 2 done' }).click()
  await expect(page.getByText('2/2 sets')).toBeVisible()

  // Something else has taken all the room there was.
  await page.evaluate(() => {
    for (let size = 1_000_000, n = 0; size >= 1; ) {
      try {
        localStorage.setItem(`filler-${n}`, 'x'.repeat(size))
        n++
      } catch {
        size = Math.floor(size / 2)
      }
    }
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Finish workout' }).click()

  const full = page.getByRole('alertdialog', { name: 'This browser has no room left' })
  await expect(full).toBeVisible()
  await full.getByRole('button', { name: 'Try again' }).click()
  await expect(full.getByText('Still no room.')).toBeVisible()
  await expect.poll(() => onServer(page, name)).toEqual([8])
  await expect(full.getByText('Everything you logged is on your server.')).toBeVisible()
  expect(await onDevice(page, name)).toEqual([])
  await page.screenshot({ path: test.info().outputPath('no-room.png') })

  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) if (key.startsWith('filler-')) localStorage.removeItem(key)
  })
  await full.getByRole('button', { name: 'Try again' }).click()
  await expect(full).toBeHidden()
  await expect(page.getByText('Workout complete!')).toBeVisible()
  expect(await onDevice(page, name)).toEqual([8])
})
