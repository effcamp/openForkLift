// @vitest-environment happy-dom
// The phone's save is there and cannot be read: the app does not start, and says so until it can (main.ts).
import { afterEach, expect, it, vi } from 'vitest'

const { loadSave, started } = vi.hoisted(() => ({
  loadSave: vi.fn<() => Promise<void>>(),
  started: vi.fn<() => void>()
}))
vi.mock('./store/profile/loading.ts', () => ({ loadSave }))
vi.mock('./start.tsx', () => {
  started()
  return {}
})
vi.mock('./lib/catalogue-store.ts', () => ({ startWithStoredCatalogue: async () => {} }))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it('starts the app only once the save is read, however often that takes', async () => {
  vi.stubEnv('VITE_MOBILE', '1')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  loadSave.mockRejectedValueOnce(new Error('EIO')).mockRejectedValueOnce(new Error('EIO')).mockResolvedValue()
  const app = import('./main.ts')
  const boot = () => document.getElementById('boot')
  for (const times of [1, 2]) {
    await vi.waitFor(() => {
      expect(loadSave).toHaveBeenCalledTimes(times)
      expect(boot()?.dataset.leaving).toBe('1')
    })
    expect(boot()?.textContent).toContain('ForkLift could not read your data')
    expect(started).not.toHaveBeenCalled()
    boot()?.querySelector('button')?.click()
  }
  await app
  expect(loadSave).toHaveBeenCalledTimes(3)
  expect(started).toHaveBeenCalledTimes(1)
})
