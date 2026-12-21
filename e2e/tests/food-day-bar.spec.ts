// The diary's day bar on a Galaxy S24 (360 px wide): stepping to another day with ‹ and › must not
// move the arrows, whatever the date is called, or the next tap misses. The date goes back
// to today, the calendar beside it to any day, and a swipe on the totals to the next one.
//
// Only the bar is under test, so the API is answered here: signed in, and every other call fails
// (the page still draws its bar without a day).
import { expect, type Page, test } from '@playwright/test'
import { openApp } from '../open-app.ts'

test.use({ viewport: { width: 360, height: 780 } })

const signedIn = (page: Page) =>
  page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/trpc/')) return route.fulfill({ status: 404, json: {} })
    const answers = url.pathname
      .slice('/api/trpc/'.length)
      .split(',')
      .map(proc =>
        proc === 'auth.me'
          ? { result: { data: { user: { id: 1, name: 'Fred', username: 'fred' } } } }
          : proc === 'system.config'
            ? { result: { data: {} } }
            : { error: { message: 'not here', code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500 } } }
      )
    return route.fulfill({ json: url.searchParams.has('batch') ? answers : answers[0] })
  })

test('the day arrows stay put from one day to the next', async ({ page }) => {
  await signedIn(page)
  const title = page.getByRole('heading', { name: 'Food', level: 1 })
  await openApp(page, '/#/food', title)
  const prev = page.getByRole('button', { name: 'Previous day' })
  const next = page.getByRole('button', { name: 'Next day' })
  const places = async () => ({
    prev: await prev.boundingBox(),
    next: await next.boundingBox(),
    title: (await title.boundingBox())?.height
  })
  const onToday = await places()

  for (const day of ['Yesterday', /^\w{3} \d{1,2} \w{3}$/]) {
    await prev.click()
    await expect(page.getByRole('button', { name: /, back to today$/ })).toHaveText(day)
    expect(await places()).toEqual(onToday)
  }

  // today again, from the date itself
  const today = page.getByRole('button', { name: 'Today', exact: true })
  await page.getByRole('button', { name: /, back to today$/ }).click()
  await expect(today).toBeVisible()
  expect(await places()).toEqual(onToday)

  // and from the calendar beside it
  await prev.click()
  await page.getByRole('button', { name: 'Calendar' }).click()
  await page.getByRole('dialog').last().getByRole('button', { name: 'Today', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(today).toBeVisible()
  expect(await places()).toEqual(onToday)
})

test('left open over midnight, the diary moves to the new day', async ({ page }) => {
  await signedIn(page)
  await page.clock.install({ time: new Date(2026, 11, 18, 23, 58) })
  await openApp(page, '/#/food', page.getByRole('heading', { name: 'Food', level: 1 }))
  const today = page.getByRole('button', { name: 'Today', exact: true })
  await expect(today).toBeVisible()
  const asked = page.waitForRequest(
    r => r.url().includes('food.diary.day') && decodeURIComponent(r.url()).includes('2026-12-19')
  )
  await page.clock.fastForward('03:00')
  await asked
  await expect(today).toBeVisible()
  await page.getByRole('button', { name: 'Previous day' }).click()
  await expect(page.getByRole('button', { name: /, back to today$/ })).toHaveText('Yesterday')
})
