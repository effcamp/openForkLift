import { expect, type Locator, type Page, type Request } from '@playwright/test'

// Chromium drops every request in flight when a network interface comes or goes on the machine,
// requests to localhost included, and starting or stopping a container does that: the dev stack's
// own Postgres a second or two before the first test, or another worktree's at any time. The dev
// server sends the app as hundreds of modules and a browser never asks again for one that failed,
// so the page stayed blank for good.
export const DROPPED = 'net::ERR_NETWORK_CHANGED'
const TRIES = 4

/**
 * Opens `path` on a freshly loaded page and waits for `ready`. Starts over only when the network
 * changed under the load; any other failure is the app's and fails the test. `onRetry` runs before
 * each new start, for a test that collects what the page reports.
 */
export async function openApp(page: Page, path: string, ready: Locator, onRetry?: () => void): Promise<void> {
  for (let left = TRIES - 1; ; left--) {
    // the app's address again would only move within the page (#/food), keeping what it failed to load
    await page.goto('about:blank')
    let drop = () => {}
    const dropped = new Promise<'dropped'>(resolve => {
      drop = () => resolve('dropped')
    })
    const note = (r: Request) => {
      if (r.failure()?.errorText === DROPPED) drop()
    }
    page.on('requestfailed', note)
    const load = async () => {
      await page.goto(path)
      await expect(ready).toBeVisible()
    }
    const loaded = load().then(
      () => 'ready' as const,
      (e: Error) => {
        if (e.message.includes(DROPPED)) return 'dropped' as const
        throw e
      }
    )
    try {
      if ((await (left > 0 ? Promise.race([loaded, dropped]) : loaded)) === 'ready') return
    } finally {
      page.off('requestfailed', note)
    }
    if (left === 0) throw new Error(`${path}: the network changed under every one of ${TRIES} loads`)
    // interfaces come and go in bursts
    await page.waitForTimeout(500)
    onRetry?.()
  }
}

/** The same, for a test that takes the connection away and then looks at the history: that screen is code of its own,
 *  fetched when it is first opened or once the app is idle, and without a connection the dev server can't send it. */
export async function openAppWithHistory(page: Page, path: string, ready: Locator): Promise<void> {
  await openApp(page, '/#/history', page.getByRole('heading', { name: 'History', level: 1 }))
  await page.goto(path)
  await expect(ready).toBeVisible()
}
