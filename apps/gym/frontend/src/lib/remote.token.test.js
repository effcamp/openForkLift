import { describe, it, expect, vi, beforeEach } from 'vitest'

// The device token is kept in the platform's secure storage, not in the pairing file
// (lib/remote.js). The file keeps it only while the secure store will not hold it.
let file = null
const store = new Map()
let persists = true
let readFails = 0
vi.mock('./mobile.js', () => ({
  loadRemoteFile: async () => (file ? JSON.parse(JSON.stringify(file)) : null),
  saveRemoteFile: async d => { file = JSON.parse(JSON.stringify(d)) }
}))
vi.mock('./secure-store.js', () => ({
  AFTER_FIRST_UNLOCK: 2,
  secureSet: async (k, v) => { if (v) store.set(k, v); else store.delete(k) },
  secureRemove: async k => { store.delete(k) },
  securePersisted: async k => persists && store.has(k),
  secureRead: async k => { if (readFails > 0) { readFails--; throw new Error('keystore busy') } return store.get(k) || null }
}))
const auth = vi.fn()
vi.mock('./api.js', () => ({
  deviceSignIn: async () => ({ token: 'fls_new', user: { id: 'u1', name: 'Olga' } }),
  setRemoteAuth: (...a) => auth(...a)
}))
vi.mock('./cf-access.js', () => ({ clearCfAccess: async () => {} }))
vi.mock('./channel.js', () => ({ httpsOnlyBuild: async () => false }))

const R = await import('./remote.js')
const KEY = 'forklift.deviceToken'

describe('the device token lives in secure storage', () => {
  beforeEach(() => { file = null; store.clear(); persists = true; readFails = 0; auth.mockClear() })

  it('pairing writes the token to the secure store and not to the file', async () => {
    await R.connect('gym.example.com', 'correct horse battery 1')
    expect(store.get(KEY)).toBe('fls_new')
    expect(file).toEqual({ mode: 'remote', base: 'https://gym.example.com', user: { id: 'u1', name: 'Olga' } })
    expect(JSON.stringify(file)).not.toContain('fls_')
    expect((await R.loadRemote()).token).toBe('fls_new')
  })

  it('a phone paired before the move keeps working, and its file lets go of the token', async () => {
    file = { mode: 'remote', base: 'https://gym.example.com', token: 'fls_old', user: { id: 'u1' } }
    expect((await R.loadRemote()).token).toBe('fls_old')
    expect(store.get(KEY)).toBe('fls_old')
    expect(file.token).toBeUndefined()
    expect((await R.loadRemote()).token).toBe('fls_old')
  })

  it('keeps the token in the file while the secure store will not hold it', async () => {
    persists = false
    await R.connect('gym.example.com', 'correct horse battery 1')
    expect(file.token).toBe('fls_new')
    file.token = 'fls_new'; store.clear()
    expect((await R.loadRemote()).token).toBe('fls_new')
    expect(file.token).toBe('fls_new')
  })

  it('tries a failed read once more before giving up', async () => {
    await R.connect('gym.example.com', 'pw')
    readFails = 1
    expect((await R.loadRemote()).token).toBe('fls_new')
    readFails = 2
    const r = await R.loadRemote()
    expect(r.token).toBe('')
    expect(r.base).toBe('https://gym.example.com')
  }, 10000)

  it('disconnecting removes the token and unpairs the phone', async () => {
    await R.connect('gym.example.com', 'pw')
    await R.forgetRemote()
    expect(store.has(KEY)).toBe(false)
    expect(file).toEqual({ mode: 'unpaired' })
    expect(R.chooseLocal).toBeUndefined()
  })

  it('a phone from the old local mode has no token to read', async () => {
    file = { mode: 'local' }
    expect(await R.loadRemote()).toEqual({ mode: 'local' })
  })

  it('takes the new token the server hands over and drops the old one', async () => {
    await R.connect('gym.example.com', 'pw')
    auth.mockClear()
    await R.adoptDeviceToken('fls_next')
    expect(store.get(KEY)).toBe('fls_next')
    expect(JSON.stringify(file)).not.toContain('fls_')
    expect((await R.loadRemote()).token).toBe('fls_next')
    expect(auth).toHaveBeenCalledWith('https://gym.example.com', 'fls_next')
  })

  it('ignores a token when the phone is not paired', async () => {
    await R.adoptDeviceToken('fls_next')
    expect(store.has(KEY)).toBe(false)
    expect(file).toBe(null)
  })
})
