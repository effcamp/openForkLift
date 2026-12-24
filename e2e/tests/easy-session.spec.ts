// "Easy session" (issue #549), offline: started easy, the top set brought back with one tap, the rest of another workout
// made easy and undone, and the next targets as if no easy workout had been there. Runs against the whole dev stack.
import { expect, test, type Page } from '@playwright/test'
import { device, makeOwner, put, weightOf } from '../device.ts'
import { openAppWithHistory } from '../open-app.ts'

const card = (page: Page) => page.locator('.wl-unit').first()

test('an easy session leaves the top set to you, and the next targets alone', async ({ browser, request, baseURL }) => {
  test.setTimeout(60_000)
  await makeOwner(request, baseURL)
  const { page } = await device(browser, baseURL)
  const name = `Easy ${Date.now()}`
  await put(page, baseURL, 'routine', {
    id: `e2e-${crypto.randomUUID()}`,
    name,
    emoji: 'barbell',
    // Lifts no other spec trains: what they suggest next goes by the history.
    ex: [
      { id: '0032', sets: 1, reps: 5, weight: 100, prog: 'linear', backoffSets: { sets: 2, pct: 20, reps: 8 } },
      { id: '0334', sets: 3, reps: 10, weight: 10, prog: 'linear' }
    ]
  })
  await openAppWithHistory(page, '/#/workout', page.getByText(name).first())
  await page.context().setOffline(true)
  const { weight } = await weightOf(page, name)

  const startEasy = async () => {
    await page.goto('/#/home')
    await page.getByRole('button', { name: /Choose a different workout|Start (a|another) workout/ }).click()
    await page.getByRole('switch', { name: 'Easy session' }).click()
    await page.getByRole('dialog').getByText(name).click()
    const sheet = page.locator('[data-easy-workout]')
    await expect(sheet).toContainText(new RegExp(`Optional: ${weight}.*5`))
    await expect(sheet).toContainText('Just for today.')
    await sheet.getByRole('button', { name: 'Start easy session' }).click()
  }
  // An exercise that is done folds, so the count at the top says how far it is.
  const tickAll = async (sets: number) => {
    const open = page.locator('.wl-unit').getByRole('checkbox', { checked: false })
    for (let done = 1; done <= sets; done++) {
      await open.first().click()
      await expect(page.locator('.whdr')).toContainText(`${done}/${sets}`)
    }
  }
  const finish = async () => {
    await page.getByRole('dialog').getByRole('button', { name: 'Finish workout' }).click()
    await expect(page.getByRole('dialog')).toContainText('Workout complete!')
  }

  // Easy, all of it: two lighter sets each, and next time is the plan as it was.
  await startEasy()
  const top = page.getByRole('button', { name: /Do the top set: / })
  await expect(top).toBeVisible()
  await expect(page.locator('.whdr')).toContainText('0/4')
  await tickAll(4)
  await finish()
  await expect(page.getByRole('dialog')).toContainText(new RegExp(`Next time: ${weight} \\S+ × 5`))
  await expect(page.getByRole('dialog').getByText('Easy', { exact: true })).toHaveCount(2)
  await page.getByRole('button', { name: 'Nice!' }).click()

  // The next one is as planned again. The rest of it made easy, that undone, and easy again with the top set back.
  await page.goto('/#/workout')
  await page.getByText(name).last().click()
  await expect(page.locator('.whdr')).toContainText('0/6')
  const easier = async () => {
    await page.locator('.whdr').getByRole('button', { name: 'Workout options' }).click()
    await page.getByRole('button', { name: /Make the rest easy/ }).click()
    await expect(page.locator('.whdr')).toContainText('0/4')
  }
  await easier()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator('.whdr')).toContainText('0/6')
  await easier()
  await top.click()
  await expect(top).toHaveCount(0)
  await expect(page.locator('.whdr')).toContainText('0/5')
  await expect(card(page).getByRole('checkbox')).toHaveCount(3)
  await tickAll(5)
  await finish()
  // Done after all, it counts: a step up for this lift, and the other one stays where it was.
  await expect(page.getByRole('dialog').getByText(/step up/)).toHaveCount(1)
  await page.context().close()
})
