// The workout header's timeline (issue #478): the minutes left and the finish time are there from the start,
// follow the ticks, and stay on one line on a narrow phone with large text and hours on the clock.
import { expect, test } from '@playwright/test'
import { device, makeOwner, put } from '../device.ts'
import { openApp } from '../open-app.ts'

test('the header says when the workout is over, on one line however narrow', async ({ browser, request, baseURL }) => {
  test.setTimeout(60_000)
  await makeOwner(request, baseURL)
  const { page } = await device(browser, baseURL)
  const name = `Time ${Date.now()}`
  const lift = { sets: 3, reps: 10, weight: 60, restSec: 90 }
  await put(page, baseURL, 'routine', {
    id: `e2e-${crypto.randomUUID()}`,
    name,
    emoji: 'barbell',
    ex: [
      { id: '0025', ...lift },
      { id: '0027', ...lift }
    ]
  })
  await page.clock.install()
  const routine = page.getByText(name).first()
  await openApp(page, '/#/workout', routine)
  await routine.click()

  // Two times 90 s to set up, 3 × 40 s of sets and 2 × 90 s of rest: 13 minutes.
  const left = page.locator('[data-time-left]')
  await expect(left).toHaveText(/^−1[34] min · \d\d?:\d\d\s[AP]M$/)
  await expect(page.locator('[data-time-said]')).toHaveText(/^About 1[34] minutes left, done around \d\d?:\d\d\s[AP]M$/)

  await page.getByRole('checkbox', { name: 'Set 1 done' }).first().click()
  await expect(page.locator('.whdr')).toContainText('1/6')
  await expect(left).toHaveText(/^−1\d min · \d\d?:\d\d\s[AP]M$/)

  // Two hours on, at 320 px with the largest text.
  await page.clock.fastForward('02:00:00')
  await page.setViewportSize({ width: 320, height: 640 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '140%'
  })
  const line = page.locator('.wtime')
  await expect(line).toContainText(/12\d:\d\d/)
  await expect(left).toBeInViewport({ ratio: 1 })
  const box = await line.evaluate(el => ({
    over: el.scrollWidth - el.clientWidth,
    lines: el.scrollHeight / parseFloat(getComputedStyle(el).lineHeight)
  }))
  expect(box.over).toBe(0)
  expect(box.lines).toBeLessThan(1.5)

  await page.context().close()
})
