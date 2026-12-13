// Passkeys end to end, with Chromium's virtual authenticator standing in for a phone's
// fingerprint: sign up without a password, sign out, sign back in with one tap, manage keys.
import { expect, test, type CDPSession, type Page } from '@playwright/test'

test.describe.configure({ mode: 'serial' })

let page: Page
let cdp: CDPSession
const email = `pk-${Date.now()}@example.test`

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage()
  cdp = await page.context().newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  })
})
test.afterAll(async () => page.close())

test('sign up with a passkey and no password', async () => {
  await page.goto('/register')
  await page.getByLabel('Your name').fill('Pia Passkey')
  await page.getByLabel('Email').fill(email)
  await expect(page.getByLabel('Password')).toHaveCount(0)
  await page.getByRole('button', { name: 'Create account with a passkey' }).click()
  await expect(page).toHaveURL(/\/welcome/)
  await page.getByRole('button', { name: 'Skip' }).click()
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible()
})

test('sign out, then back in with one tap and no email', async () => {
  await page.goto('/settings')
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page).toHaveURL(/\/login/)
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click()
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible()
})

test('settings: the passkey is listed, the last one cannot go, a password can be set', async () => {
  await page.goto('/settings/account')
  const section = page.locator('section', { hasText: 'Passkeys' }).first()
  await expect(section.locator('.lrow', { hasText: /Chrome|Passkey/ }).first()).toBeVisible()
  await expect(page.getByText('No password yet', { exact: false })).toBeVisible()
  // removing the only way in is refused
  await section.locator('.lrow', { hasText: /Chrome|Passkey/ }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'only way in' })).toBeVisible()
  await page.keyboard.press('Escape')
  // a first password needs no current one
  await page.getByRole('button', { name: 'Set a password' }).click()
  await expect(page.getByLabel('Current password')).toHaveCount(0)
  await page.getByLabel('New password').fill('a perfectly fine password')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Change password' })).toBeVisible()
})
