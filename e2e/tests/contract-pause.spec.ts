// An app from before a breaking change of the API (docs/API_CONTRACT.md): it stops syncing and says
// so, what is logged meanwhile stays on the device, and it all goes out once the app is updated. The
// app's own contract number is swapped on its way to the server, which is the real one.
import { expect, test } from '@playwright/test'
import { openApp } from '../open-app.ts'
import { rpcPath } from '../rpc.ts'

const PASSWORD = 'correct horse battery staple'

test('an app of an older contract keeps its changes until it is updated', async ({ page, baseURL }) => {
  test.setTimeout(45_000)
  const headers = { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' }
  // the first run makes the owner; a reused database already has one
  const made = await page.request.post('/api/register/password', {
    data: { name: 'Lifter', password: PASSWORD },
    headers
  })
  if (!made.ok())
    expect((await page.request.post('/api/login/password', { data: { password: PASSWORD }, headers })).ok()).toBe(true)
  const d = new Date()
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const name = `Paused ${Date.now()}`
  /** How many entries of this name the server has today. */
  const logged = async () => {
    const r = await page.request.get(rpcPath('food.diary.day'), { params: { input: JSON.stringify({ date: today }) } })
    expect(r.ok()).toBe(true)
    const day = (await r.json()) as { result: { data: { meals: { entries: { name: string }[] }[] } } }
    return day.result.data.meals.flatMap(m => m.entries).filter(e => e.name === name).length
  }

  const food = page.getByRole('heading', { name: 'Food', level: 1 })
  await openApp(page, '/#/food', food)
  const OLD = /[?&]contract=/
  // The server refuses the older number, and says its own as one above the app's.
  await page.route(OLD, async r => {
    const answer = await r.fetch({
      url: r
        .request()
        .url()
        .replace(/contract=\d+/, 'contract=-1')
    })
    const body = (await answer.text()).replace(/"contract":\d+/g, '"contract":999')
    await r.fulfill({ response: answer, body })
  })
  await openApp(page, '/#/food', food)
  await expect(page.getByText('Refresh to keep syncing', { exact: false })).toBeVisible()

  // Reading still works, and a quick entry is taken and kept here.
  const sheet = page.getByRole('dialog').last()
  await page.getByRole('button', { name: 'Add to the diary', exact: true }).click()
  await page.getByRole('button', { name: 'Quick entry', exact: true }).click()
  await sheet.getByRole('textbox', { name: 'Name' }).fill(name)
  await sheet
    .getByRole('spinbutton', { name: 'kcal' })
    .or(sheet.getByRole('textbox', { name: 'kcal' }))
    .first()
    .fill('123')
  await sheet.getByRole('button', { name: 'Log', exact: true }).click()
  await expect(page.getByText('Waiting to send: 1', { exact: false })).toBeVisible()
  expect(await logged()).toBe(0)

  // Updated: the refresh the line offers.
  await page.unroute(OLD)
  await openApp(page, '/#/food', food)
  await expect(page.getByText('Refresh to keep syncing', { exact: false })).toHaveCount(0)
  await expect.poll(logged).toBe(1)
})
