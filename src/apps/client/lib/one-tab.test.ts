// @vitest-environment happy-dom
// Which tab runs the app, with the browser's locks played by the test. Two real tabs: e2e/tests/one-tab.spec.ts.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { onlyTab } from './one-tab.ts'

type Hold = () => unknown
const request = vi.fn<(name: string, how: LockOptions, hold: Hold) => Promise<unknown>>()
const boot = () => document.getElementById('boot')

/** Whether the app may start by now. */
async function started(locks: unknown): Promise<() => Promise<boolean>> {
  vi.stubGlobal('navigator', { locks })
  let yes = false
  void onlyTab().then(() => (yes = true))
  return async () => {
    await vi.advanceTimersByTimeAsync(1000)
    return yes
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  document.body.innerHTML = '<div id="boot" aria-hidden="true"><svg></svg></div>'
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('starts at once with the lock, and leaves the boot screen alone', async () => {
  request.mockImplementation(async (_name, _how, hold) => hold())
  expect(await (await started({ request }))()).toBe(true)
  expect(boot()?.querySelector('svg')).not.toBeNull()
  expect(request).toHaveBeenCalledTimes(1)
})

it('starts where there are no locks, or none to be had', async () => {
  expect(await (await started(undefined))()).toBe(true)
  request.mockRejectedValue(new DOMException('denied', 'SecurityError'))
  expect(await (await started({ request }))()).toBe(true)
})

it('says that another tab has it, stops waiting for it, and takes it over when asked', async () => {
  request.mockImplementation(
    (_name, { signal, steal }, hold) =>
      new Promise((resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        if (steal) resolve(hold())
      })
  )
  const may = await started({ request })
  expect(await may()).toBe(false)
  expect(boot()?.textContent).toContain('ForkLift is open in another tab')
  // Neither the start nor its watchdog takes this away (index.html).
  expect(boot()?.dataset.leaving).toBe('1')
  expect(request.mock.lastCall?.[1].signal?.aborted).toBe(true)

  boot()?.querySelector('button')?.click()
  expect(await may()).toBe(true)
  expect(request.mock.lastCall?.[1]).toEqual({ steal: true })
  expect(boot()?.dataset.leaving).toBeUndefined()
})

it('loaded ahead of being shown, waits for that before it asks', async () => {
  request.mockReset().mockImplementation(async (_name, _how, hold) => hold())
  Object.defineProperty(document, 'prerendering', { value: true, configurable: true })
  const may = await started({ request })
  expect(await may()).toBe(false)
  expect(request).not.toHaveBeenCalled()
  expect(boot()?.textContent).not.toContain('another tab')
  document.dispatchEvent(new Event('prerenderingchange'))
  expect(await may()).toBe(true)
  Reflect.deleteProperty(document, 'prerendering')
})
