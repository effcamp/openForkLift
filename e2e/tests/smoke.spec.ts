import { expect, test } from '@playwright/test'
import { DROPPED, openApp } from '../open-app.ts'

test('the app loads on a phone without errors', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', err => errors.push(err.message))
  page.on('console', msg => {
    // signed out, the server answers "who am I?" with a 401, which the browser logs as an error;
    // and views fetched ahead once the app is up can lose their request to a network change
    const signedOut = /status of 401/.test(msg.text()) && msg.location().url.includes('/api/')
    const expected = signedOut || msg.text().includes(DROPPED)
    if (msg.type() === 'error' && !expected) errors.push(`${msg.text()} ${msg.location().url}`)
  })

  // Signed out, the welcome screen offers the password sign-in (there is no guest mode).
  const signIn = page.getByRole('button', { name: 'Sign in', exact: true })
  await openApp(page, '/', signIn, () => (errors.length = 0))
  // The app renders into #root; the boot fallback in index.html only shows when it fails.
  await expect(page.locator('#root')).not.toBeEmpty()
  await page.waitForLoadState('networkidle')

  expect(errors).toEqual([])
})
