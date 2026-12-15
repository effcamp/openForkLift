// The Food page's top bar on a Galaxy S24 (360 px wide): stepping to another day with ‹ and ›
// added a "Today" button to the bar, which left the title ~17 px, broke "Food" one letter a line
// and dropped the arrows down the page. The date now takes you back to today itself, so the bar
// keeps one width and the arrows stay put whichever day is shown.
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
    const date = page.getByRole('button', { name: /back to today$/ })
    await expect(date).toHaveText(day)
    expect(await places()).toEqual(onToday)
  }

  // the date brings today back
  await page.getByRole('button', { name: /back to today$/ }).click()
  await expect(page.getByText('Today', { exact: true })).toBeVisible()
  expect(await places()).toEqual(onToday)
})
