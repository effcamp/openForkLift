// Two tabs of one browser (#502): one runs the app, the other says so, and "Use it here" moves it over. The tab that was
// left saves and sends nothing more, also when an answer reaches it late. Runs against the whole dev stack.
import { expect, test, type Page, type Request, type Route } from '@playwright/test'
import { device, makeOwner, onDevice, put, workoutsOnServer } from '../device.ts'
import { openApp } from '../open-app.ts'

const elsewhere = (page: Page) => page.getByText('ForkLift is open in another tab')
const useHere = (page: Page) => page.getByRole('button', { name: 'Use it here' })
const PUSH = /sync\.push/

/** What a page asks the server for from now on. */
function requestsOf(page: Page): string[] {
  const out: string[] = []
  page.on('request', (r: Request) => {
    if (r.url().includes('/api/')) out.push(new URL(r.url()).pathname)
  })
  return out
}
const opIds = (r: Request) =>
  [...(r.postData() ?? '').matchAll(/"opId":"([^"]+)"/g)].map(m => m[1]).filter(id => id !== undefined)

/** One browser, signed in, with a routine to train. */
async function signedIn(
  ...[browser, request, baseURL]: [Parameters<typeof device>[0], Parameters<typeof makeOwner>[0], string | undefined]
) {
  await makeOwner(request, baseURL)
  const { page } = await device(browser, baseURL)
  const name = `Tab ${crypto.randomUUID().slice(0, 8)}`
  const ex = [{ id: '0025', sets: 2, reps: 8, weight: 60 }]
  await put(page, baseURL, 'routine', { id: `e2e-${crypto.randomUUID()}`, name, emoji: 'barbell', ex })
  return { page, name }
}

test('the tab that was left saves and sends nothing, and what it had no answer for goes out from the new one', async ({
  browser,
  request,
  baseURL
}) => {
  test.setTimeout(90_000)
  const { page: old, name } = await signedIn(browser, request, baseURL)
  // Every write that reaches the storage from the old tab.
  await old.addInitScript(() => {
    const { setItem } = Storage.prototype
    const written: string[] = []
    Object.assign(window, { written })
    Storage.prototype.setItem = function (key: string, value: string) {
      written.push(key)
      setItem.call(this, key, value)
    }
  })
  // Asked past Playwright, which waits for a page that is on its way to another.
  const cdp = await old.context().newCDPSession(old)
  const ask = async (expression: string) =>
    (await cdp.send('Runtime.evaluate', { expression, returnByValue: true })).result.value as unknown
  const writes = () => ask('written.length')
  await openApp(old, '/#/workout', old.getByText(name).first())
  await old.waitForLoadState('networkidle')

  // The finished workout reaches the server, and the answer is held back.
  let land = async () => {}
  const sent = new Promise<string[]>(resolve => {
    void old.route(PUSH, async (route: Route) => {
      const response = await route.fetch()
      land = () => route.fulfill({ response })
      resolve(opIds(route.request()))
    })
  })
  await old.getByText(name).first().click()
  await old.getByRole('checkbox', { name: 'Set 1 done' }).click()
  await old.getByRole('checkbox', { name: 'Set 2 done' }).click()
  await old.getByRole('dialog').getByRole('button', { name: 'Finish workout' }).click()
  const batch = await sent
  expect(batch.length).toBeGreaterThan(0)

  const now = await old.context().newPage()
  const asked = requestsOf(now)
  await now.goto('/#/history')
  await expect(elsewhere(now)).toBeVisible()
  expect(asked).toEqual([])

  // The page that takes the old one's place is slow to come: until then the old one is still there.
  let reload = async () => {}
  await old.route(
    url => url.pathname === '/',
    route => {
      reload = () => route.continue()
    }
  )
  const again = now.waitForRequest(PUSH)
  await useHere(now).click()
  await expect.poll(() => ask('document.body.innerText')).toContain('ForkLift is open in another tab')
  expect(opIds(await again)).toEqual(expect.arrayContaining(batch))
  await expect(now.getByText(name).first()).toBeVisible()
  await expect(elsewhere(now)).toHaveCount(0)

  const after = requestsOf(old)
  const before = await writes()
  expect(before).toBeGreaterThan(0)
  await land()
  await ask("void window.dispatchEvent(new Event('online'))") // makes the app ask the server at once
  await now.waitForTimeout(3000) // longer than an edit waits before it is sent
  expect(after).toEqual([])
  expect(await writes()).toBe(before)

  expect((await workoutsOnServer(now, name)).map(w => w.version)).toEqual([1])
  expect(await onDevice(now, name)).toHaveLength(1)

  // And back again.
  await old.unroute(PUSH)
  await reload()
  await useHere(old).click()
  await expect(old.getByText(name).first()).toBeVisible()
  await expect(elsewhere(now)).toBeVisible()
  await expect(useHere(now)).toBeVisible()
  // Its own reload is no second tab.
  await old.unrouteAll()
  await old.reload()
  await expect(old.getByText(name).first()).toBeVisible()
  await expect(elsewhere(old)).toHaveCount(0)
  await old.context().close()
})

test('a running workout and its rest go on in the other tab, also when the first one was asleep', async ({
  browser,
  request,
  baseURL
}) => {
  test.setTimeout(90_000)
  const { page: old, name } = await signedIn(browser, request, baseURL)
  await openApp(old, '/#/workout', old.getByText(name).first())
  await old.getByText(name).first().click()
  await old.getByRole('checkbox', { name: 'Set 1 done' }).click()
  await expect(old.getByText('1/2 sets')).toBeVisible()
  const rest = (page: Page) => page.getByRole('button', { name: 'Skip', exact: true })
  await expect(rest(old)).toBeVisible()

  const cdp = await old.context().newCDPSession(old)
  await cdp.send('Page.setWebLifecycleState', { state: 'frozen' })
  const now = await old.context().newPage()
  await now.goto('/#/workout')
  await useHere(now).click()
  await expect(now.getByText('1/2 sets')).toBeVisible()
  await expect(rest(now)).toBeVisible()
  await now.getByRole('checkbox', { name: 'Set 1 done' }).click() // taken back
  await expect(now.getByText('0/2 sets')).toBeVisible()

  await cdp.send('Page.setWebLifecycleState', { state: 'active' })
  await expect(useHere(old)).toBeVisible()
  await expect(rest(old)).toHaveCount(0)
  await now.reload()
  await expect(now.getByText('0/2 sets')).toBeVisible()

  // The one that runs it is closed: nothing to wait for.
  await now.close()
  await useHere(old).click()
  await expect(old.getByText('0/2 sets')).toBeVisible()
  await old.context().close()
})

test('without locks, on plain http, every tab opens the app', async ({ browser, request, baseURL }) => {
  const { page: a, name } = await signedIn(browser, request, baseURL)
  const context = a.context()
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'locks', { value: undefined }))
  const b = await context.newPage()
  for (const page of [a, b]) await openApp(page, '/#/workout', page.getByText(name).first())
  await expect(elsewhere(a)).toHaveCount(0)
  await context.close()
})
