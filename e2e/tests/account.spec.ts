// The account, through the app's own screens: sign in, make an API token, sign out (on the
// server too), sign in again, and revoke the token.
import { expect, test } from '@playwright/test'
import { openApp } from '../open-app.ts'

const PASSWORD = 'correct horse battery staple'

test('sign in, make an API token, sign out, sign in again, and revoke it', async ({ page, baseURL }) => {
  test.setTimeout(45_000)
  const headers = { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' }
  // the first run makes the owner; a reused database already has one
  await page.request.post('/api/register/password', { data: { name: 'Lifter', password: PASSWORD }, headers })
  await page.context().clearCookies()
  // a call the server does not serve would pass for "offline" in places that keep quiet about it
  const missing: string[] = []
  page.on('response', r => {
    if (r.status() === 404 && r.url().includes('/api/')) missing.push(r.url())
  })
  const signIn = async () => {
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Sign in' })
    await sheet.getByRole('textbox', { name: 'Password' }).fill(PASSWORD)
    await sheet.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByRole('heading', { name: /^Hi / })).toBeVisible()
  }
  // through Settings, as a person gets there: the page is there once the server has said it has tokens
  const openTokens = async () => {
    await page.goto('/#/settings')
    await page.getByRole('button', { name: 'Integrations' }).click()
    await page.getByRole('button', { name: /^API tokens/ }).click()
  }
  await openApp(page, '/', page.getByRole('button', { name: 'Sign in', exact: true }))
  await signIn()
  await openTokens()
  await page.getByRole('button', { name: 'New token' }).click()
  const name = `e2e ${Date.now()}`
  await page.getByRole('textbox', { name: 'Name' }).fill(name)
  await page.getByRole('button', { name: 'Make token' }).click()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByText(name)).toBeVisible()
  await page.goto('/#/settings/account')
  await expect(page.getByText('All synced')).toBeVisible()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
  // signed out on the server too: the browser's session is gone, so a new start does not bring it back
  await page.reload()
  await signIn()
  await openTokens()
  await page.getByText(name).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click()
  await expect(page.getByText(name)).toHaveCount(0)
  expect(missing).toEqual([])
})
