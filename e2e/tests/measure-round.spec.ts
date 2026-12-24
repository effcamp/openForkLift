// The guided round of measurements (issue #552), without a connection: measured twice, left halfway, gone on with after a
// restart, and on the server once the connection is back, with the single tries beside the day's values.
import { expect, test } from '@playwright/test'
import { device, exchange, makeOwner } from '../device.ts'

test('a round is left, gone on with and synced', async ({ browser, request, baseURL }) => {
  await makeOwner(request, baseURL)
  const { page, offline, online } = await device(browser, baseURL)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const heading = (name: string) => page.getByRole('heading', { name, level: 1, exact: true })
  const type = async (value: string) => {
    await page.getByRole('textbox').fill(value)
    await page.keyboard.press('Enter')
  }
  // A round of today that a run before this one left would be gone on with.
  const left = (await exchange(page, baseURL)).filter(
    r => !r.deleted && (r.kind === 'measurement' || r.id.startsWith('measureRounds:'))
  )
  if (left.length)
    await exchange(
      page,
      baseURL,
      left.map(({ kind, id }) => ({ kind, id, at: Date.now(), deleted: true }))
    )
  // Both screens are code of their own, which the dev server can't send without a connection.
  await page.goto('/#/measurements/round')
  await expect(heading('Measure step by step')).toBeVisible()
  await page.goto('/#/measurements')
  await expect(button('Start')).toBeVisible()
  await offline()

  await button('Start').click()
  await button('All 14 spots').click()
  await button('Start').click()
  await expect(heading('Neck')).toBeVisible()
  await type('38.2')
  await expect(page.getByText('measure once more')).toBeVisible()
  await type('38.6')
  await expect(heading('Chest')).toBeVisible()
  await button('Skip').click()
  await type('84')
  await button('Once is enough').click()
  await expect(heading('Hips')).toBeVisible()

  await button('Body measurements').click()
  await expect(page.getByText('2 of 14 spots measured today')).toBeVisible()
  await button('Go on').click()
  await expect(heading('Hips')).toBeVisible()

  await online()
  await expect
    .poll(async () => {
      const records = (await exchange(page)).filter(r => !r.deleted)
      const day = records.find(r => r.kind === 'measurement')?.data as { neck?: number; waist?: number } | undefined
      const round = records.find(r => r.id.startsWith('measureRounds:'))?.data as
        | { spots: Record<string, unknown> }
        | undefined
      return [day?.neck, day?.waist, round?.spots.neck, round?.spots.chest]
    })
    .toEqual([38.4, 84, { tries: [38.2, 38.6] }, { skipped: true }])
})
