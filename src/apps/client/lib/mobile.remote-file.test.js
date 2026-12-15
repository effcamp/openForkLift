// The pairing file (opengym-remote.json) can hold the phone's session token. It stays in the
// app's files, excluded by name in its backup rules (android-backup.test.js).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ files: new Map(), platform: 'android' }))
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => h.platform } }))
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {
    readFile: async ({ path, directory }) => {
      const k = directory + '/' + path
      if (!h.files.has(k)) throw new Error('File does not exist')
      return { data: h.files.get(k) }
    },
    writeFile: async ({ path, directory, data }) => { h.files.set(directory + '/' + path, data) },
  },
}))

let M
beforeEach(async () => {
  h.files.clear()
  vi.resetModules()
  vi.stubEnv('VITE_MOBILE', '1')
  M = await import('./mobile.ts')
})

const PAIRED = { mode: 'remote', base: 'https://gym.example', token: 'tok', user: { id: 'u1' } }

describe('the pairing file', () => {
  it('with nothing saved is still "never decided"', async () => {
    expect(await M.loadRemoteFile()).toBeNull()
  })

  it('stays where its backup rules exclude it', async () => {
    await M.saveRemoteFile(PAIRED)
    expect([...h.files.keys()]).toEqual(['DATA/opengym-remote.json'])
    expect(await M.loadRemoteFile()).toEqual(PAIRED)
  })
})
