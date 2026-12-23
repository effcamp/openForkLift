// Supersets changed during a workout (issue #568): one is split up, and an exercise of it joins the next one as a
// third. A routine saved from the workout has them as they were done, and the one it was started from stays the same.
// Runs against the whole dev stack.
import { expect, test, type Locator } from '@playwright/test'
import { device, exchange, makeOwner, put } from '../device.ts'
import { openAppWithHistory } from '../open-app.ts'

test('an exercise leaves its superset and joins another one', async ({ browser, request, baseURL }) => {
  test.setTimeout(60_000)
  await makeOwner(request, baseURL)
  const { page } = await device(browser, baseURL)
  const name = `Rows ${Date.now()}`
  const lift = { sets: 2, reps: 10, weight: 20, prog: 'off' }
  const [rows, calves, face, crunch] = [
    { id: '1323', ...lift, sg: 'a', sgName: 'Rows and calves', sgRest: 60 },
    { id: '1050', ...lift, sg: 'a', sgName: 'Rows and calves', sgRest: 60 },
    { id: '3697', ...lift, sg: 'b', sgName: 'Face and abs', sgRest: 75 },
    { id: '0175', ...lift, sg: 'b', sgName: 'Face and abs', sgRest: 75 }
  ]
  await put(page, baseURL, 'routine', {
    id: `e2e-${crypto.randomUUID()}`,
    name,
    emoji: 'barbell',
    ex: [rows, calves, face, crunch]
  })
  const routine = page.getByText(name).first()
  await openAppWithHistory(page, '/#/workout', routine)
  await routine.click()
  const units = page.locator('.wl-unit')
  await expect(units).toHaveCount(2)

  const calfRaise = page.locator('.exhd', { hasText: /calf raise/i })
  const menu = async (item: string) => {
    await calfRaise.getByRole('button', { name: 'More' }).click()
    await page.getByRole('dialog').getByText(item, { exact: true }).click()
  }
  const tickAll = async (scope: Locator) => {
    for (const set of [1, 2])
      for (const box of await scope.getByRole('checkbox', { name: `Set ${set} done` }).all()) await box.click()
  }

  await menu('Take out of superset')
  await expect(units).toHaveCount(3)
  await tickAll(units.first())
  await expect(units.nth(1).getByText('Current')).toBeVisible()

  // The rows are done: only the next superset is left to join, and it keeps its own name and rest.
  await menu('Superset with…')
  await page.getByRole('dialog').getByText('Face and abs · 0 / 4 sets').click()
  await expect(units).toHaveCount(2)
  await expect(units.nth(1).getByText('Face and abs · back-to-back, 1:15 rest after each round')).toBeVisible()
  await expect(units.nth(1).locator('.exhd')).toHaveCount(3)
  await tickAll(units.nth(1))
  await page.getByRole('button', { name: 'Finish workout', exact: true }).last().click()
  await page.getByRole('button', { name: 'Nice!' }).click()

  await page.goto('/#/history')
  await page.getByText(name).first().click()
  await page.getByRole('button', { name: 'Workout options' }).click()
  await page.getByText('Save as routine', { exact: true }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect
    .poll(async () => {
      type Slot = { id: string; sg?: string; sgRest?: number }
      const all = (await exchange(page)).filter(r => r.kind === 'routine' && r.data.name === name)
      return all
        .map(r => (r.data as { ex: Slot[] }).ex.map(e => `${e.id} ${e.sg ? e.sgRest : '-'}`).join(', '))
        .toSorted()
    })
    .toEqual(['1323 -, 3697 75, 0175 75, 1050 75', '1323 60, 1050 60, 3697 75, 0175 75'])
  await page.context().close()
})
