// @vitest-environment happy-dom
// The usage counts (lib/usage.ts): what they name, what they never hold, and when they are sent.
import { readFileSync } from 'node:fs'
import { beforeEach, expect, it, vi } from 'vitest'
import { t } from '@forklift/core/i18n'
import { today } from '@forklift/core/time'

const { mutate } = vi.hoisted(() => ({ mutate: vi.fn<(input: unknown) => Promise<{ ok: true }>>() }))
vi.mock('./trpc.ts', () => ({ trpcClient: { usage: { add: { mutate } } } }))
import { buttonName, screenOf } from './usage.ts'

const at = (html: string, sel = '*') => {
  document.body.innerHTML = html
  return buttonName(document.body.querySelector(sel))
}

it('a button is named by the app’s words, and only when they come first', () => {
  for (const s of ['Track', 'Close', 'chest', 'Sound']) t(s)
  expect(at('<button class="row"><i></i><b>Track</b><span>82 kg</span></button>', 'i')).toBe('Track')
  expect(at('<button aria-label="Close"><svg></svg></button>')).toBe('Close')
  // An exercise's row: its name is first, then its muscle, which is a word of the app.
  expect(at('<button class="item"><b>My own press</b><span>chest</span></button>')).toBe('(button.item)')
  expect(at('<button class="item">Peanut butter</button>')).toBe('(button.item)')
  expect(at('<button class="chip on">chest</button>')).toBe('(button.chip)')
  expect(at('<p>Track</p>')).toBeNull()
})
it('a label and its field are one tap', () => {
  const html = '<label>Sound<input type="checkbox"></label>'
  expect(at(html, 'label')).toBeNull()
  expect(at(html, 'input')).toBe('Sound')
})

it('a screen never holds an id: every route of the app with one is known', () => {
  const app = readFileSync('App.tsx', 'utf8')
  const routes = [...app.matchAll(/<Route path="([^"*]+)"/g)].map(m => m[1] ?? '')
  expect(routes.length).toBeGreaterThan(20)
  for (const route of routes) {
    // A settings page is the app's own name for it.
    if (route === '/settings/:page') continue
    expect(screenOf(route.replace(/:\w+/, 'abcdef')), route).toBe(route.replace(/:\w+/, ':id'))
  }
  expect(screenOf('/settings/backup')).toBe('/settings/backup')
  expect(screenOf('/food/foods/new')).toBe('/food/foods/new')
  expect(screenOf('/else/0628915123456')).toBe('/else/:id')
})

interface Config {
  signed_in?: boolean
  usage_stats?: boolean
}
async function start(config: Config | null) {
  vi.resetModules()
  const usage = await import('./usage.ts')
  let tell = () => {}
  const state = { config }
  usage.startUsage({ getState: () => state, subscribe: fn => (tell = fn) })
  return {
    ...usage,
    hear(c: Config) {
      state.config = c
      tell()
    }
  }
}
const on: Config = { signed_in: true, usage_stats: true }
const opened = (screen: string, count: number) => ({ day: today(), screen, name: '', count })
beforeEach(() => {
  localStorage.clear()
  mutate.mockReset().mockResolvedValue({ ok: true })
})

it('counts nothing until the server asks for it', async () => {
  const u = await start(null)
  u.countScreen('/food')
  u.hear({ signed_in: true })
  u.countScreen('/food')
  expect(mutate).not.toHaveBeenCalled()
  expect(localStorage.getItem('forklift_usage')).toBeNull()
})

it('keeps what did not arrive for the next start, and sends it once', async () => {
  const u = await start(on)
  u.countScreen('/food')
  u.countScreen('/food')
  mutate.mockRejectedValueOnce(new Error('offline'))
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.waitFor(() => expect(localStorage.getItem('forklift_usage')).toContain('/food'))
  expect(mutate).toHaveBeenCalledTimes(1)

  // No answer yet from the server, and it still counts.
  const next = await start(null)
  next.countScreen('/stats')
  next.hear(on)
  await vi.waitFor(() => expect(mutate).toHaveBeenCalledTimes(2))
  expect(mutate).toHaveBeenLastCalledWith({ client: 'web', counts: [opened('/food', 2), opened('/stats', 1)] })
  await vi.waitFor(() => expect(localStorage.getItem('forklift_usage')).toBe('{"on":true,"counts":{}}'))
})

it('turned off on the server, it stops and forgets', async () => {
  const u = await start(on)
  u.countScreen('/food')
  u.hear({ signed_in: true })
  u.countScreen('/food')
  expect(localStorage.getItem('forklift_usage')).toBeNull()
  expect(mutate).not.toHaveBeenCalled()
})
