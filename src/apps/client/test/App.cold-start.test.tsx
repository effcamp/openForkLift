// @vitest-environment happy-dom
// The closed phone app opened by a reminder: the link takes it straight to a food screen while it is
// still reading, from the phone's own storage, the token for the server it is paired with. What the screen asks
// in that moment waits for the answer. It used to be refused at once, and since nothing asks again
// after such a refusal, a paired phone went on saying it was not connected to a server (#422).
import type * as Capacitor from '@capacitor/core'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fakeServer } from './utils/food-server.ts'
import { putSaveIn } from './utils/saved.ts'

const phone = vi.hoisted(() => {
  vi.stubEnv('VITE_MOBILE', '1') // lib/mobile.ts MOBILE
  return { link: '', files: new Map<string, string>(), read: Promise.resolve() }
})

vi.mock('@capacitor/core', async importOriginal => {
  const { saveFilePlugin } = await import('./utils/phone-files.ts')
  const plugin = saveFilePlugin({
    files: phone.files,
    at: (step, name) => (step === 'read' && name === 'forklift-token.json' ? phone.read : undefined)
  })
  const core = await importOriginal<typeof Capacitor>()
  return {
    ...core,
    registerPlugin: (name: string, ...more: []) => (name === 'SaveFile' ? plugin : core.registerPlugin(name, ...more))
  }
})
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: async () => ({ remove: async () => {} }),
    getLaunchUrl: async () => ({ url: phone.link }),
    exitApp: async () => {}
  }
}))
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    cancel: async () => {},
    checkPermissions: async () => ({ display: 'denied' }),
    schedule: async () => {}
  }
}))

const USER = { id: 'u1', name: 'Tester' }
const NOT_CONNECTED = 'This phone is not connected to a server.'
/** Signed in the last time the app ran: this is what lets a screen show before the start is done. */
function paired(base: string | null = 'https://gym.example.com') {
  putSaveIn(phone.files, { user: USER, owner: USER.id, pairing: base ? { base } : null })
  phone.files.set('DATA/forklift-token.json', JSON.stringify({ token: 'TOKEN' }))
}

let root: Root
let host: HTMLElement
let server: ReturnType<typeof fakeServer>
/** Ends the phone's storage read, which every test starts in the middle of. */
let storageAnswers: () => void

const text = () => document.querySelector('#app')?.textContent ?? ''
const wait = (ms: number) =>
  act(async () => {
    await new Promise(r => setTimeout(r, ms))
  })
const until = async (seen: () => boolean) => {
  for (let i = 0; i < 1500 && !seen(); i++) await wait(10)
}

beforeEach(() => {
  vi.resetModules() // each test is a new start of the app
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  window.scrollTo = () => {}
  window.location.hash = ''
  phone.files.clear()
  phone.read = new Promise(r => {
    storageAnswers = r
  })
  server = fakeServer({
    'auth.me': () => ({ user: USER }),
    'system.config': () => ({ signed_in: true }),
    'sync.pull': () => ({ records: [], cursor: 0, more: false }),
    'food.stack.list': () => ({ items: [] }),
    'food.intakes.list': () => ({ items: [] }),
    'food.foods.recent': () => ({ items: [] })
  })
  host = document.createElement('div')
  document.body.appendChild(host)
})
afterEach(async () => {
  storageAnswers()
  await wait(0)
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

async function tapReminder(link: string) {
  phone.link = link
  await (await import('../store/profile/loading.ts')).loadSave() // as main.ts does first
  const { default: App } = await import('../App.tsx')
  const { queryClient } = await import('../lib/query.ts')
  root = createRoot(host)
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    )
  })
}

// Starting the app from scratch reads all its modules again: seconds of it on a busy machine.
vi.setConfig({ testTimeout: 30_000 })

it('opens Supplements loading, and shows them once the phone knows its server', async () => {
  paired()
  await tapReminder('forklift://food?open=supplements')
  await until(() => text().includes('Supplements'))
  await wait(100) // what it asks leaves a tick later (lib/trpc.ts batches)
  expect(text()).toContain('Supplements')
  expect(text()).not.toContain(NOT_CONNECTED)

  storageAnswers()
  await until(() => text().includes('No supplements yet'))
  expect(text()).toContain('No supplements yet')
  expect(text()).not.toContain(NOT_CONNECTED)
  expect(server.asked()).toContain('food.stack.list')
})

it('opens Add food for a meal the same way', async () => {
  paired()
  await tapReminder('forklift://food?open=add&meal=lunch')
  await until(() => location.hash.startsWith('#/food/add') && text() !== '')
  await wait(100)
  expect(text()).not.toContain(NOT_CONNECTED)
  expect(server.requests).toBe(0)

  storageAnswers()
  await until(() => server.calls.some(c => c.path === 'food.foods.recent'))
  await wait(100)
  expect(location.hash).toContain('meal=lunch')
  expect(text()).not.toContain(NOT_CONNECTED)
})

it('still says so on a phone that has lost its server', async () => {
  paired(null)
  await tapReminder('forklift://food?open=supplements')
  storageAnswers()
  await until(() => text().includes(NOT_CONNECTED))
  expect(text()).toContain(NOT_CONNECTED)
  expect(server.requests).toBe(0)
})

it('says the server cannot be reached when the phone is offline', async () => {
  paired()
  server.online = false
  await tapReminder('forklift://food?open=supplements')
  storageAnswers()
  await until(() => text().includes('Could not reach the server'))
  expect(text()).toContain('Could not reach the server')
  expect(text()).not.toContain(NOT_CONNECTED)
})
