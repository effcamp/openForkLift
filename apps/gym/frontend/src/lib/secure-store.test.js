// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

// A stand-in for what @capacitor/core's registerPlugin() really returns: a Proxy that turns ANY
// property — `then` included — into a method wrapper whose native call fails asynchronously
// without ever invoking the callbacks it was handed. Resolving a promise with that object makes
// the promise wait for `then` to call back, which it never does (issues #42 / #58).
const calls = []
const backing = new Map()
const impl = {
  get: async k => (backing.has(k) ? backing.get(k) : null),
  set: async (k, v) => { backing.set(k, v) },
  remove: async k => backing.delete(k)
}
const SecureStorage = new Proxy({}, {
  get(_, prop) {
    if (prop === '$$typeof') return undefined
    if (prop === 'toJSON') return () => ({})
    return (...args) => {
      calls.push(String(prop))
      if (impl[prop]) return impl[prop](...args)
      return Promise.reject(new Error(`"SecureStorage.${String(prop)}()" is not implemented on android`))
    }
  }
})
vi.mock('@aparajita/capacitor-secure-storage', () => ({ SecureStorage }))

const secrets = await import('./secure-store.ts')

const within = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`hung for ${ms} ms`)), ms))])

describe('secure-store against a Capacitor-style plugin proxy', () => {
  beforeEach(() => { calls.length = 0; backing.clear() })

  it('a round trip settles instead of waiting on the proxy\'s never-answering then()', async () => {
    await within(secrets.secureSet('test.key', 'secret-1'), 1000)
    expect(await within(secrets.secureRead('test.key'), 1000)).toBe('secret-1')
    await within(secrets.secureRemove('test.key'), 1000)
    expect(await within(secrets.secureRead('test.key'), 1000)).toBe(null)
    expect(calls).not.toContain('then')
  })

  it('goes through the platform store, not the in-memory fallback', async () => {
    await within(secrets.secureSet('test.key', 'secret-2'), 1000)
    expect([...backing.keys()]).toEqual(['test.key'])
    expect(calls).toEqual(['set'])
  })
})

describe('securePersisted', () => {
  beforeEach(() => { calls.length = 0; backing.clear() })
  it('is true only when the platform store holds the key', async () => {
    expect(await secrets.securePersisted('p.key')).toBe(false)
    await secrets.secureSet('p.key', 'v')
    expect(await secrets.securePersisted('p.key')).toBe(true)
    await secrets.secureRemove('p.key')
    expect(await secrets.securePersisted('p.key')).toBe(false)
  })
})
