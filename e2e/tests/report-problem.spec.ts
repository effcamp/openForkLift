// Settings → Report a problem (components/ProblemSheet.tsx): the report reaches the server, with a
// picture, and holds what was tapped but nothing that was typed.
import { expect, test } from '@playwright/test'
import { openApp } from '../open-app.ts'

const PASSWORD = 'correct horse battery staple'

test('a problem report is sent, and kept for later while offline', async ({ page, baseURL, context }) => {
  const headers = { Origin: baseURL ?? '', 'Sec-Fetch-Site': 'same-origin' }
  const made = await page.request.post('/api/register/password', {
    data: { name: 'Speedy', password: PASSWORD },
    headers
  })
  if (!made.ok())
    expect((await page.request.post('/api/login/password', { data: { password: PASSWORD }, headers })).ok()).toBe(true)
  await openApp(page, '/#/food/add?q=secret-cake', page.locator('#app > .page').first())
  await openApp(page, '/#/settings', page.getByText('Report a problem'))

  await page.getByText('Report a problem').click()
  const sheet = page.getByRole('dialog').last()
  await sheet.getByRole('textbox').fill('The title is cut off')
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), sheet.getByText('Add a picture').click()])
  await chooser.setFiles({ name: 'shot.png', mimeType: 'image/png', buffer: await page.screenshot() })
  await expect(sheet.getByRole('img', { name: 'The picture' })).toBeVisible()
  await expect(sheet).toContainText('Goes to your own server and stays there.')
  await sheet.getByText('What else is sent').click()
  await expect(sheet.locator('.problem-details')).toContainText('"Report a problem"')
  await expect(sheet.locator('.problem-details')).toContainText('screen /food/add?q')
  await expect(sheet.locator('.problem-details')).not.toContainText('secret-cake')

  const [sent] = await Promise.all([
    page.waitForRequest(r => r.url().includes('/api/trpc/reports.send')),
    sheet.getByRole('button', { name: 'Send report' }).click()
  ])
  const body = sent.postDataJSON() as { note: string; screenshot: { data: string }; trail: string[] }
  expect(body.note).toBe('The title is cut off')
  expect(body.screenshot.data.length).toBeGreaterThan(1000)
  expect((await sent.response())?.status()).toBe(200)
  await expect(page.getByRole('status').filter({ hasText: 'Report sent' })).toBeVisible()

  // without a connection it waits on the device, and goes once there is one
  await page.getByText('Report a problem').click()
  await context.setOffline(true)
  await page.getByRole('dialog').last().getByRole('textbox').fill('Offline one')
  await page.getByRole('dialog').last().getByRole('button', { name: 'Send report' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'kept on this device' })).toBeVisible()
  const later = page.waitForResponse(r => r.url().includes('/api/trpc/reports.send') && r.ok())
  await context.setOffline(false)
  expect((await later).request().postDataJSON()).toMatchObject({ note: 'Offline one' })
})
