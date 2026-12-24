// @vitest-environment happy-dom
// Which screens a problem report takes no picture of by itself: a report may be published.
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('./mobile.ts', async importOriginal => ({ ...(await importOriginal<object>()), MOBILE: true }))
vi.mock('./trpc.ts', () => ({ trpcClient: {} }))
const screenshot = vi.hoisted(() => vi.fn<() => Promise<{ data: string }>>(async () => ({ data: 'aGk=' })))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'android', isPluginAvailable: () => true },
  registerPlugin: () => ({ screenshot })
}))
import { captureMoment } from './problem-report.ts'

beforeEach(() => {
  document.body.innerHTML = '<p>Neck</p>'
  screenshot.mockClear()
})

it('takes a picture of an ordinary screen', async () => {
  expect((await captureMoment(true)).screenshot).toBe('aGk=')
})

it.each(['intg-secret', 'spot-photo own-place'])('takes none while .%s is on it', async cls => {
  document.body.innerHTML += `<div class="${cls}"></div>`
  expect((await captureMoment(true)).screenshot).toBeNull()
  expect(screenshot).not.toHaveBeenCalled()
})
