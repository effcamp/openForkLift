// Adding a product by photographing its nutrition table (mock vision provider in e2e).
import { expect, test } from '@playwright/test'
import sharp from 'sharp'

test('read a nutrition label into the add-a-product form', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `label-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Reader' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  await page.goto('/contribute')
  const jpeg = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#f4f4f4' } }).jpeg().toBuffer()
  await page.getByTestId('label-input').setInputFiles({ name: 'label.jpg', mimeType: 'image/jpeg', buffer: jpeg })
  await expect(page.getByText('Filled in from the photo')).toBeVisible()
  await expect(page.locator('#c-protein')).toHaveValue('33')
  await expect(page.locator('#c-energy')).toHaveValue('380')
  await expect(page.locator('#c-salt')).toHaveValue('0.5')
  await expect(page.locator('#c-name')).toHaveValue('Protein bar')
})
