// The Android app updating itself: what counts as a newer app, and when it may go in.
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
const phone = {
  versionCode: 8000,
  updatedAt: 0,
  ready: 0,
  readyVersion: '',
  refused: false,
  allowed: true,
  metered: false
}
/** What the installs put in. */
const installed: number[] = []
const calls: string[] = []
const plans: { allowed: boolean; notBefore: number }[] = []
const listeners: Record<string, (v: never) => void> = {}
const plugin = {
  state: async () => ({ ...phone }),
  download: async (o: { versionCode: number }) => {
    calls.push('download')
    if (net.broken) throw new Error('the download is damaged')
    Object.assign(phone, { ready: o.versionCode, readyVersion: `0.9.${o.versionCode - 9000}` })
  },
  plan: async (o: { allowed: boolean; notBefore: number }) => {
    plans.push(o)
  },
  install: async () => {
    calls.push('install')
    installed.push(phone.ready)
  },
  allow: async () => {
    calls.push('allow')
  },
  addListener: async (e: string, fn: (v: never) => void) => {
    listeners[e] = fn
  }
}
const native = { updater: true }
const net = {
  server: '0.9.0' as unknown,
  page: null as unknown,
  asked: [] as string[],
  broken: false,
  up: true,
  hangs: false
}
let active: () => void = () => {}

vi.mock('@capacitor/core', () => ({
  Capacitor: { isPluginAvailable: () => native.updater },
  registerPlugin: () => plugin
}))
vi.mock('./mobile.ts', () => ({ MOBILE: true, onAppActive: (fn: () => void) => (active = fn) }))
vi.mock('./net-log.ts', () => ({ logRequest: () => true }))
vi.mock('./trail.ts', () => ({ note: () => {}, errorText: String }))
vi.mock('./api.ts', () => ({
  api: async () => {
    if (net.hangs) return new Promise(() => {})
    if (!net.up) throw new Error('offline')
    return { ok: true, version: net.server }
  }
}))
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
  vi.useRealTimers()
  Object.assign(phone, { versionCode: 8000, updatedAt: 0, ready: 0, readyVersion: '', refused: false })
  Object.assign(phone, { allowed: true, metered: false })
  Object.assign(net, { server: '0.9.0', page: release(9000), asked: [], broken: false, up: true, hangs: false })
  native.updater = true
  Object.assign(app, { S: {}, sync: { lastSynced: 1, lastError: null } })
  Object.assign(ui, { timer: null, toasts: [] })
  calls.length = installed.length = plans.length = stores.app.length = stores.ui.length = 0
})

describe('looking for a newer app', () => {
  it('asks for the release the server runs, and downloads its newer app', async () => {
    const m = await start()
    expect(net.asked).toEqual(['https://github.com/effcamp/openForkLift/releases/download/v0.9.0/android.json'])
    expect(calls).toEqual(['download'])
    expect(m.useAppUpdate.getState()).toMatchObject({ ready: '0.9.0', needsTap: false, step: 'idle', server: '0.9.0' })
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

  it('does not run without the updater', async () => {
    native.updater = false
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
    expect(m.useAppUpdate.getState()).toMatchObject({ ready: '0.9.0', step: 'idle' })
    await m.updateNow()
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
    net.broken = true
    await m.updateNow()
    expect(ui.toasts[1]).toBe('The update could not be downloaded. Try again later.')
    expect(calls).toEqual(['download'])
  })

  it('offers a tap when Android refused, and keeps quiet when the person cancelled', async () => {
    const m = await start()
    listeners.failed?.({ cancelled: true, message: '' } as never)
    expect(m.useAppUpdate.getState()).toMatchObject({ needsTap: true, step: 'idle' })
    expect(ui.toasts).toEqual([])
  })
})

describe('an older version is ready, and a newer one is out', () => {
  // 0.9.0 was downloaded hours ago; the server has gone on to 0.9.1.
  async function oneReady() {
    const m = await start()
    expect(m.useAppUpdate.getState()).toMatchObject({ ready: '0.9.0', release: { version: '0.9.0' } })
    calls.length = 0
    net.server = '0.9.1'
    net.page = release(9001, { version: '0.9.1' })
    return m
  }

  it('installs the newer one in one tap, on mobile data too', async () => {
    const m = await oneReady()
    phone.metered = true
    await m.updateNow()
    expect(calls).toEqual(['download', 'install'])
    expect(installed).toEqual([9001])
  })

  it('installs the ready one offline, and when the newer one does not come through', async () => {
    const m = await oneReady()
    net.up = false
    await m.updateNow()
    expect(calls).toEqual(['install'])
    listeners.failed?.({ cancelled: true, message: '' } as never)
    net.up = true
    net.broken = true
    await m.updateNow()
    expect(calls).toEqual(['install', 'download', 'install'])
    expect(installed).toEqual([9000, 9000])
    expect(ui.toasts).toEqual([])
  })

  it('waits a few seconds for a network that does not answer, and says so', async () => {
    const m = await oneReady()
    net.hangs = true
    vi.useFakeTimers()
    const tap = m.updateNow()
    await vi.advanceTimersByTimeAsync(5000)
    expect(m.useAppUpdate.getState()).toMatchObject({ step: 'checking', ready: '0.9.0' })
    expect(calls).toEqual([])
    await vi.advanceTimersByTimeAsync(1500)
    await tap
    expect(installed).toEqual([9000])
  })

  it('takes two taps in a row as one', async () => {
    const m = await oneReady()
    await Promise.all([m.updateNow(), m.updateNow()])
    await m.updateNow() // Android has it, and has not closed the app yet
    expect(calls).toEqual(['download', 'install'])
  })

  it('leaves a workout alone that was started during the download', async () => {
    const m = await oneReady()
    const tap = m.updateNow()
    app.S = { active: { entries: [] } }
    await tap
    expect(calls).toEqual(['download'])
    expect(m.useAppUpdate.getState()).toMatchObject({ step: 'idle', ready: '0.9.1' })
    await m.updateNow() // asked for in the workout
    expect(calls).toEqual(['download', 'install'])
  })

  it('takes a tap again when Android never answered the install', async () => {
    const m = await oneReady()
    vi.useFakeTimers()
    await m.updateNow()
    expect(m.useAppUpdate.getState().step).toBe('installing')
    await vi.advanceTimersByTimeAsync(121000)
    expect(m.useAppUpdate.getState().step).toBe('idle')
    await m.updateNow()
    expect(installed).toEqual([9001, 9001])
  })

  it('looks when the page opens, not again within a minute, and leaves mobile data alone', async () => {
    const m = await oneReady()
    phone.metered = true
    m.lookOnOpen()
    await settle()
    expect(net.asked).toHaveLength(1) // the look at the start is seconds old
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61000 })
    const steps: string[] = []
    m.useAppUpdate.subscribe(s => steps.push(s.step))
    m.lookOnOpen()
    m.lookOnOpen()
    await settle()
    expect(net.asked).toHaveLength(2)
    expect(calls).toEqual([])
    // The row kept its button, and names the newer one now.
    expect(new Set(steps)).toEqual(new Set(['idle']))
    expect(m.useAppUpdate.getState()).toMatchObject({ ready: '0.9.0', release: { version: '0.9.1' } })
  })

  it('counts a tap while that look still runs, however long the network takes', async () => {
    const m = await oneReady()
    net.hangs = true
    vi.useFakeTimers({ now: Date.now() + 61000 })
    m.lookOnOpen()
    const tap = m.updateNow()
    expect(m.useAppUpdate.getState().step).toBe('checking')
    await vi.advanceTimersByTimeAsync(13000)
    await tap
    expect(calls).toEqual(['install'])
  })

  it('does not go back when the server names an older one, or none', async () => {
    const m = await oneReady()
    await m.downloadUpdate()
    for (const page of [release(9000), release(8000), null]) {
      net.page = page
      expect(await m.downloadUpdate()).toBe(true)
      expect(m.useAppUpdate.getState()).toMatchObject({ ready: '0.9.1', release: { version: '0.9.1' } })
    }
    expect(calls).toEqual(['download'])
  })

  it('knows the one from an earlier start before it has reached the server', async () => {
    Object.assign(phone, { ready: 9000, readyVersion: '0.9.0' })
    net.up = false
    const m = await start()
    expect(m.useAppUpdate.getState()).toMatchObject({ ready: '0.9.0', release: { version: '0.9.0' }, step: 'idle' })
    await m.updateNow()
    expect(installed).toEqual([9000])
  })
})
