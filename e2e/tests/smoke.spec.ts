import { expect, test } from '@playwright/test'

test('the app loads on a phone without errors', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })

  await page.goto('/')
  // The app renders into #root; the boot fallback in index.html only shows when it fails.
  await expect(page.locator('#root')).not.toBeEmpty()
  // Signed out, the welcome screen offers the password sign-in (there is no guest mode).
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
  await page.waitForLoadState('networkidle')

  // No API is running in this smoke test, so failed requests to /api are expected; anything
  // else in the console is a real problem.
  const unexpected = errors.filter((e) => !/\/api\/|Failed to load resource/.test(e))
  expect(unexpected).toEqual([])
})
