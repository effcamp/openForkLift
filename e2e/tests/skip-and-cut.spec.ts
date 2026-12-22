// Skipping an exercise and running out of time (issue #475), offline: a skipped exercise stays in the list
// and comes back with a tap, and what is cut is no miss, so the next session asks for the same weight.
// Runs against the whole dev stack.
import { expect, test } from '@playwright/test'
import { device, makeOwner, put, weightOf } from '../device.ts'
import { openAppWithHistory } from '../open-app.ts'

test('an exercise is skipped, and the sets there was no time for are no miss', async ({
  browser,
  request,
  baseURL
}) => {
  test.setTimeout(60_000)
  await makeOwner(request, baseURL)
  const { page } = await device(browser, baseURL)
  const name = `Skip ${Date.now()}`
  const lift = { sets: 3, reps: 8, weight: 60, prog: 'linear' }
  await put(page, baseURL, 'routine', {
    id: `e2e-${crypto.randomUUID()}`,
    name,
    emoji: 'barbell',
    // Three no other spec trains: what they suggest next goes by the history.
    ex: [
      { id: '0047', ...lift },
      { id: '0118', ...lift, sg: 'a' },
      { id: '0405', ...lift, sg: 'a' }
    ]
  })
  const routine = page.getByText(name).first()
  await openAppWithHistory(page, '/#/workout', routine)
  await routine.click()
  await expect(page.getByRole('checkbox', { name: 'Set 1 done' }).first()).toBeVisible()
  await page.context().setOffline(true)
  const { weight, unit } = await weightOf(page, name)

  // Skip: one tap, the next exercise opens, and Undo takes it back.
  const units = page.locator('.wl-unit')
  const skip = async () => {
    await units.first().getByRole('button', { name: 'More' }).first().click()
    await page.getByRole('dialog').getByText('Skip', { exact: true }).click()
    await expect(units.first().getByText('Skipped')).toBeVisible()
    await expect(units.nth(1).getByText('Current')).toBeVisible()
  }
  await skip()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(units.first().getByText('Current')).toBeVisible()

  // One set in, skipped, and back with a tap: the set is still ticked.
  await units.first().getByRole('checkbox', { name: 'Set 1 done' }).click()
  await skip()
  await units.first().getByRole('button', { name: 'Bring it back' }).click()
  await expect(units.first().getByRole('checkbox', { name: 'Set 1 done' })).toBeChecked()
  await expect(units.first().getByRole('checkbox', { name: 'Set 3 done' })).not.toBeChecked()

  // Out of time: what is left is cut, and the workout is saved with what was done.
  await page.getByRole('button', { name: /Finish workout early/ }).click()
  await page.getByRole('dialog').getByText('Ran out of time').click()
  await expect(page.getByRole('dialog')).toContainText(`Next time: ${weight} ${unit} × 8 · same again`)
  await page.getByRole('button', { name: 'Nice!' }).click()

  // The history says how much was cut.
  await page.goto('/#/history')
  await page.getByText(name).first().click()
  await expect(page.getByRole('dialog').getByText('2 sets cut')).toBeVisible()
  await page.context().close()
})
