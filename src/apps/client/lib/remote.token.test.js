import { describe, it, expect, vi, beforeEach } from 'vitest'

// The device token is kept in the platform's secure storage, not in the app's save (lib/remote.ts). A file of its own
// has it only while the secure store will not hold it.
const files = new Map()
const store = new Map()
let persists = true
let readFails = 0
vi.mock('./save-file.ts', () => ({
  readFile: async name => files.get(name) ?? null,
  writeFile: async (name, data) => { files.set(name, data) },
  dropFile: async name => { files.delete(name) }
}))
vi.mock('./secure-store.ts', () => ({
  AFTER_FIRST_UNLOCK: 2,
  secureSet: async (k, v) => { if (v) store.set(k, v); else store.delete(k) },
  secureRemove: async k => { store.delete(k) },
  securePersisted: async k => persists && store.has(k),
  secureRead: async k => { if (readFails > 0) { readFails--; throw new Error('keystore busy') } return store.get(k) || null }
}))
const auth = vi.fn()
vi.mock('./api.ts', () => ({
  deviceSignIn: async () => ({ token: 'fls_new', user: { id: 'u1', name: 'Olga' } }),
  setRemoteAuth: (...a) => auth(...a)
}))
vi.mock('./cf-access.ts', () => ({ clearCfAccess: async () => {} }))
vi.mock('./build-info.ts', () => ({ httpsOnlyBuild: async () => false }))

const R = await import('./remote.ts')
const KEY = 'forklift.deviceToken'
const FILE = 'forklift-token.json'
const SERVER = 'https://gym.example.com'

describe('the device token lives in secure storage', () => {
  beforeEach(() => { files.clear(); store.clear(); persists = true; readFails = 0; auth.mockClear() })

  it('pairing writes the token to the secure store and not to a file', async () => {
    expect(await R.connect('gym.example.com', 'correct horse battery 1')).toEqual({ id: 'u1', name: 'Olga' })
    expect(auth).toHaveBeenLastCalledWith('https://gym.example.com', 'fls_new')
    expect(JSON.parse(store.get(KEY))).toEqual({ token: 'fls_new', server: SERVER })
    expect(files.size).toBe(0)
    expect(await R.readToken(SERVER)).toBe('fls_new')
  })

  it('keeps the token in a file while the secure store will not hold it, and only then', async () => {
    persists = false
    await R.connect('gym.example.com', 'correct horse battery 1')
    expect(files.get(FILE)).toContain('fls_new')
    store.clear()
    expect(await R.readToken(SERVER)).toBe('fls_new')
    persists = true
    await R.keepToken('fls_newer', SERVER)
    expect(files.size).toBe(0)
    expect(await R.readToken(SERVER)).toBe('fls_newer')
  })

  // The app can be closed after the token was kept and before the save names the new server.
  it('is for the server it came from, and no other one gets it', async () => {
    await R.connect('gym.example.com', 'pw')
    expect(await R.readToken('https://old.example.com')).toBe('')
    store.clear()
    persists = false
    await R.connect('gym.example.com', 'pw')
    store.clear()
    expect(await R.readToken('https://old.example.com')).toBe('')
  })

  it('is read from the file when the secure store has another server’s', async () => {
    await R.connect('old.example.com', 'pw')
    files.set(FILE, JSON.stringify({ token: 'fls_file', server: SERVER }))
    expect(await R.readToken(SERVER)).toBe('fls_file')
  })

  it('one that an earlier version kept by itself is still read', async () => {
    store.set(KEY, 'fls_old')
    expect(await R.readToken(SERVER)).toBe('fls_old')
    store.clear()
    files.set(FILE, JSON.stringify({ token: 'fls_file' }))
    expect(await R.readToken(SERVER)).toBe('fls_file')
  })

  it('tries a failed read once more before giving up', async () => {
    await R.connect('gym.example.com', 'pw')
    readFails = 1
    expect(await R.readToken(SERVER)).toBe('fls_new')
    readFails = 2
    await expect(R.readToken(SERVER)).rejects.toThrow('keystore busy') // which is not "there is none"
  }, 10000)

  it('disconnecting removes the token, wherever it is', async () => {
    persists = false
    await R.connect('gym.example.com', 'pw')
    await R.forgetRemote()
    expect(store.has(KEY)).toBe(false)
    expect(files.size).toBe(0)
    expect(auth).toHaveBeenLastCalledWith('', null)
  })
})
