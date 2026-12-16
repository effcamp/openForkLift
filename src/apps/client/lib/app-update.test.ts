// The sideloaded app updating itself: what counts as a newer app, and when it may go in.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const HASH = 'a'.repeat(64)
const release = (versionCode: number, over = {}) => ({
  version: '0.9.0',
  versionCode,
  url: 'https://example.com/app.apk',
  sha256: HASH,
  size: 1,
  source: 'x',
  ...over
})

// The phone, its server and the releases page.
const phone = { versionCode: 8000, updatedAt: 0, ready: 0, refused: false, allowed: true, metered: false }
const calls: string[] = []
const plans: { allowed: boolean; notBefore: number }[] = []
const listeners: Record<string, (v: never) => void> = {}
const plugin = {
  state: async () => ({ ...phone }),
  download: async (o: { versionCode: number }) => {
    calls.push('download')
    phone.ready = o.versionCode
  },
  plan: async (o: { allowed: boolean; notBefore: number }) => {
    plans.push(o)
  },
  install: async () => {
    calls.push('install')
  },
  allow: async () => {
    calls.push('allow')
  },
  addListener: async (e: string, fn: (v: never) => void) => {
    listeners[e] = fn
  }
}
const net = { server: '0.9.0' as unknown, page: null as unknown, asked: [] as string[] }
let active: () => void = () => {}
const channel = { is: 'sideload' }

vi.mock('@capacitor/core', () => ({
  Capacitor: { isPluginAvailable: () => true },
  registerPlugin: () => plugin
}))
vi.mock('./channel.ts', () => ({ getChannel: async () => channel.is }))
vi.mock('./mobile.ts', () => ({ MOBILE: true, onAppActive: (fn: () => void) => (active = fn) }))
vi.mock('./net-log.ts', () => ({ logRequest: () => true }))
vi.mock('./trail.ts', () => ({ note: () => {}, errorText: String }))
vi.mock('./api.ts', () => ({ api: async () => ({ ok: true, version: net.server }) }))
vi.mock('./capacitor-fetch.ts', () => ({
  nativeFetch: async (url: string) => {
    net.asked.push(url)
    return { ok: !!net.page, json: async () => net.page }
  }
}))
const app = {
  user: { name: 'Dana' } as unknown,
  S: {} as { active?: unknown },
  sync: { lastSynced: 1, lastError: null as { code: string } | null }
}
const ui = { timer: null as unknown, toasts: [] as string[], toast: (m: string) => ui.toasts.push(m) }
const stores = { app: [] as (() => void)[], ui: [] as (() => void)[] }
vi.mock('../store/useStore.ts', () => ({
  useStore: { getState: () => app, subscribe: (f: () => void) => stores.app.push(f) }
}))
vi.mock('../store/useUI.ts', () => ({
  useUI: { getState: () => ui, subscribe: (f: () => void) => stores.ui.push(f) }
}))

const settle = () => new Promise(r => setTimeout(r, 5))
async function start() {
  stores.app.length = stores.ui.length = 0
  const asked = [...net.asked]
  vi.resetModules()
  const m = await import('./app-update.ts')
  app.sync.lastSynced = 1 // the last start's
  await m.startAppUpdates()
  await settle()
  expect(net.asked).toEqual(asked)
  app.sync = { ...app.sync, lastSynced: Date.now() + 1 }
  stores.app.forEach(f => f())
  await settle()
  return m
}

beforeEach(() => {
  Object.assign(phone, { versionCode: 8000, updatedAt: 0, ready: 0, refused: false, allowed: true, metered: false })
  Object.assign(net, { server: '0.9.0', page: release(9000), asked: [] })
  Object.assign(app, { S: {}, sync: { lastSynced: 1, lastError: null } })
  Object.assign(ui, { timer: null, toasts: [] })
  calls.length = plans.length = stores.app.length = stores.ui.length = 0
  channel.is = 'sideload'
})

describe('looking for a newer app', () => {
  it('asks for the release the server runs, and downloads its newer app', async () => {
    const m = await start()
    expect(net.asked).toEqual(['https://github.com/effcamp/openForkLift/releases/download/v0.9.0/android.json'])
    expect(calls).toEqual(['download'])
    expect(m.useAppUpdate.getState()).toMatchObject({ ready: true, needsTap: false, step: 'idle', server: '0.9.0' })
  })

  it('has nothing to do after a release that changed only the server', async () => {
    net.page = release(8000)
    const m = await start()
    expect(calls).toEqual([])
    expect(m.useAppUpdate.getState().release).toBeNull()
  })

  it('never goes back to an older app', async () => {
    net.page = release(7000)
    await start()
    expect(calls).toEqual([])
  })

  it('asks GitHub nothing when the server does not say a released version', async () => {
    for (const v of [undefined, 'dev', '1.0.0/../../x']) {
      net.server = v
      await start()
    }
    expect(net.asked).toEqual([])
  })

  it('leaves a release without android.json, or with one it cannot use, alone', async () => {
    for (const page of [null, 'x', release(9000, { sha256: 'short' }), release(9000, { url: 1 }), release(0.5)]) {
      net.page = page
      await start()
    }
    expect(calls).toEqual([])
  })

  it('waits with the download on mobile data, until it is asked for', async () => {
    phone.metered = true
    const m = await start()
    expect(calls).toEqual([])
    await m.updateNow()
    expect(calls).toEqual(['download', 'install'])
  })

  it('does not run in a build a store updates', async () => {
    channel.is = 'play'
    const m = await start()
    expect(m.useAppUpdate.getState().on).toBe(false)
    expect(net.asked).toEqual([])
  })
})

describe('when it may go in by itself', () => {
  it('at most once a day, but at once when syncing waits for it', async () => {
    const m = await start()
    const now = 1_800_000_000_000
    expect(m.notBefore(now, false)).toBe(now + 20 * 3600000)
    expect(m.notBefore(now, true)).toBe(0)
  })

  it('not during a workout or a rest', async () => {
    await start()
    expect(plans.at(-1)?.allowed).toBe(true)
    app.S = { active: { entries: [] } }
    stores.app.forEach(f => f())
    await settle()
    expect(plans.at(-1)?.allowed).toBe(false)
    app.S = {}
    ui.timer = { left: 60 }
    stores.ui.forEach(f => f())
    stores.app.forEach(f => f())
    await settle()
    expect(plans.at(-1)?.allowed).toBe(false)
    ui.timer = null
    stores.ui.forEach(f => f())
    await settle()
    expect(plans.at(-1)?.allowed).toBe(true)
  })

  it('looks again at once when the server finds this app too old', async () => {
    net.page = release(8000)
    await start()
    net.page = release(9000)
    app.sync = { lastSynced: 1, lastError: { code: 'app-old' } }
    stores.app.forEach(f => f())
    stores.app.forEach(f => f())
    await settle()
    expect(calls).toEqual(['download'])
    expect(plans.at(-1)).toEqual({ allowed: true, notBefore: 0 })
  })
})

describe('Update', () => {
  it('downloads and installs separately in Settings', async () => {
    phone.metered = true
    const m = await start()
    expect(await m.downloadUpdate()).toBe(true)
    expect(calls).toEqual(['download'])
    expect(m.useAppUpdate.getState()).toMatchObject({ ready: true, step: 'idle' })
    await m.installUpdate()
    expect(calls).toEqual(['download', 'install'])
  })

  it('sends to the switch first when Android does not allow installs, and carries on after it', async () => {
    phone.allowed = false
    const m = await start()
    expect(m.useAppUpdate.getState().needsTap).toBe(true)
    await m.updateNow()
    expect(calls).toEqual(['download', 'allow'])
    phone.allowed = true
    active()
    await settle()
    expect(calls).toEqual(['download', 'allow', 'install'])
  })

  it('does nothing after it when the switch stayed off', async () => {
    phone.allowed = false
    const m = await start()
    await m.updateNow()
    active()
    await settle()
    expect(calls).toEqual(['download', 'allow'])
  })

  it('says so when there is nothing newer, or it could not be fetched', async () => {
    net.page = null
    const m = await start()
    await m.updateNow()
    expect(ui.toasts).toEqual(['This is the newest app for your server.'])
    net.page = release(9000)
    plugin.download = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('the download is damaged'))
    await m.updateNow()
    expect(ui.toasts[1]).toBe('The update could not be downloaded. Try again later.')
    expect(calls).toEqual([])
  })

  it('offers a tap when Android refused, and keeps quiet when the person cancelled', async () => {
    const m = await start()
    listeners.failed?.({ cancelled: true, message: '' } as never)
    expect(m.useAppUpdate.getState()).toMatchObject({ needsTap: true, step: 'idle' })
    expect(ui.toasts).toEqual([])
  })
})
