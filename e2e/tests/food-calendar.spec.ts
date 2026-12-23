// Moving through the diary (issue #324): a swipe on the day's totals goes a day back or ahead, and
// the calendar beside the date shows which meals were logged. Days well in the past, as
// food-speed.spec.ts clears today's on the same database.
import { expect, test } from '@playwright/test'
import { openApp } from '../open-app.ts'
import { rpcPath } from '../rpc.ts'

test.use({ viewport: { width: 360, height: 780 }, hasTouch: true })

const PASSWORD = 'correct horse battery staple'

test('swipe between days, and see in the calendar what was logged', async ({ page, baseURL }) => {
  const headers = { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' }
  // whichever spec comes first makes the owner
  await expect(async () => {
    const made = await page.request.post('/api/register/password', {
      data: { name: 'Speedy', password: PASSWORD },
      headers
    })
    const ok =
      made.ok() || (await page.request.post('/api/login/password', { data: { password: PASSWORD }, headers })).ok()
    expect(ok).toBe(true)
  }).toPass()
  const ids: string[] = []
  const log = async (date: string, mealSlot: string) => {
    const r = await page.request.post(rpcPath('food.diary.add'), {
      headers,
      data: {
        date,
        mealSlot,
        custom: { name: 'Porridge', nutrients: { energy: 420 } },
        amount: 1,
        unit: 'serving',
        sourceKind: 'custom'
      }
    })
    expect(r.ok()).toBe(true)
    ids.push(((await r.json()) as { result: { data: { entry: { id: string } } } }).result.data.entry.id)
  }
  for (const meal of ['breakfast', 'lunch', 'dinner']) await log('2026-01-12', meal)
  await log('2026-01-14', 'lunch')

  const day = page.locator('.food-daybar-d')
  await openApp(page, '/#/food?date=2026-01-14', page.locator('.day-swipe'))
  // raw touches do not wait, as a click does, for the opening logo to have faded off the page
  await expect(page.locator('#boot')).toHaveCount(0)
  const box = (await page.locator('.day-swipe').boundingBox()) ?? { x: 0, y: 0, width: 0 }
  const touch = await page.context().newCDPSession(page)
  const drag = async (dx: number, dy: number) => {
    const at = { x: box.x + box.width / 2 - dx / 2, y: box.y + 40 }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] })
    for (let i = 1; i <= 8; i++)
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: at.x + (dx * i) / 8, y: at.y + (dy * i) / 8 }]
      })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  await expect(day).toHaveText(/14 Jan/)
  await drag(180, 0)
  await expect(day).toHaveText(/13 Jan/)
  await expect(page.locator('.day-swipe')).toBeVisible()
  await drag(-180, 0)
  await expect(day).toHaveText(/14 Jan/)
  await expect(page.locator('.day-swipe')).toBeVisible()
  // up the page is a scroll, not another day
  await drag(-20, -150)
  await expect(day).toHaveText(/14 Jan/)

  await page.getByRole('button', { name: 'Calendar' }).click()
  const calendar = page.getByRole('dialog')
  await expect(calendar.getByRole('button', { name: /12 Jan.*3 of 3 meals logged$/ })).toBeVisible()
  await expect(calendar.getByRole('button', { name: /14 Jan.*1 of 3 meals logged$/ })).toBeVisible()
  await calendar.getByRole('button', { name: /13 Jan.*0 of 3 meals logged$/ }).click()
  await expect(day).toHaveText(/13 Jan/)

  for (const id of ids) await page.request.post(rpcPath('food.diary.remove'), { headers, data: { id } })
})
