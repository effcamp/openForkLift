// "Short on time" (issue #476), offline: the quick version of today's routine is picked, changed and done, the
// history says so, and the next full workout asks for what the last full one led to. Runs against the whole dev stack.
import { expect, test } from '@playwright/test'
import { device, makeOwner, put, weightOf } from '../device.ts'
import { openAppWithHistory } from '../open-app.ts'

test('a short workout is one hard set of each lift, and costs nothing', async ({ browser, request, baseURL }) => {
  test.setTimeout(60_000)
  await makeOwner(request, baseURL)
  const { page } = await device(browser, baseURL)
  const name = `Short ${Date.now()}`
  const lift = { sets: 3, reps: 8, weight: 60, prog: 'linear' }
  const walk = { id: '2259', sets: 1, min: 10, speed: 5 }
  await put(page, baseURL, 'routine', {
    id: `e2e-${crypto.randomUUID()}`,
    name,
    emoji: 'barbell',
    // Lifts no other spec trains: what they suggest next goes by the history.
    ex: [walk, { id: '0043', ...lift, warmupSets: 2 }, { id: '0198', ...lift }, { id: '0294', ...lift }, walk]
  })
  const routine = page.getByText(name).first()
  await openAppWithHistory(page, '/#/workout', routine)
  await page.context().setOffline(true)
  const { weight, unit } = await weightOf(page, name)

  // The start sheet has the switch; any workout picked then opens its quick version.
  await page.goto('/#/home')
  await page.getByRole('button', { name: /Choose a different workout|Start (a|another) workout/ }).click()
  await page.getByRole('switch', { name: 'Short on time' }).click()
  await page.getByRole('dialog').getByText(name).click()
  const sheet = page.locator('[data-short-workout]')
  await expect(sheet.locator('.lrow-s')).toHaveText([
    'Left out',
    new RegExp(`${weight}.*8, stop with 1 or 2 left`),
    new RegExp(`${weight}.*8, to failure`),
    new RegExp(`${weight}.*8, to failure`),
    'Left out'
  ])
  await expect(sheet.getByRole('status')).toHaveText(/About \d+ min\./)
  await sheet.getByRole('button', { name: /Take dumbbell biceps curl out/i }).click()
  await expect(sheet.getByText('Left out', { exact: true })).toHaveCount(3)
  await sheet.getByRole('button', { name: 'Start short workout' }).click()

  // One set each, after the squat's own warm-ups.
  await expect(page.getByText('stop with 1 or 2 left')).toBeVisible()
  await expect(page.locator('.wl-skipped')).toHaveCount(3)
  await expect(page.locator('.whdr')).toContainText('0/4')
  const open = page.locator('.wl-unit').getByRole('checkbox', { checked: false })
  for (let done = 1; done <= 4; done++) {
    await open.first().click()
    await expect(page.locator('.whdr')).toContainText(`${done}/4`)
  }
  await page.getByRole('dialog').getByRole('button', { name: 'Finish workout' }).click()
  await expect(page.getByRole('dialog')).toContainText(`Next time: ${weight} ${unit} × 8`)
  await page.getByRole('button', { name: 'Nice!' }).click()

  await page.goto('/#/history')
  await page.getByText(name).first().click()
  await expect(page.getByRole('dialog')).toContainText('Short, 30 min')
  await expect(page.getByRole('dialog').getByText('2 sets cut')).toHaveCount(2)
  await page.keyboard.press('Escape')

  // It is still on for the next workout, until the full one is picked.
  await page.goto('/#/workout')
  await page.getByText(name).last().click()
  await expect(sheet).toContainText('Short on time is on')
  await sheet.getByRole('button', { name: 'Do the full workout' }).click()
  await expect(page.locator('.whdr')).toContainText('/13')
  await page.context().close()
})
