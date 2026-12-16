import { describe, expect, it } from 'vitest'
import { normalizeServerUrl, httpsRequired } from './remote.ts'

// The pairing flow lives or dies on this being forgiving about what someone types on a phone
// keyboard, while still refusing input that can't possibly be a server address.
describe('normalizeServerUrl', () => {
  it('accepts a bare host and adds https://', () => {
    expect(normalizeServerUrl('gym.example.com')).toBe('https://gym.example.com')
  })

  it('keeps an explicit scheme, including http for LAN testing', () => {
    expect(normalizeServerUrl('http://192.168.1.20:8080')).toBe('http://192.168.1.20:8080')
    expect(normalizeServerUrl('https://gym.example.com')).toBe('https://gym.example.com')
  })

  it('trims whitespace and trailing slashes but keeps a sub-path', () => {
    expect(normalizeServerUrl('  gym.example.com/  ')).toBe('https://gym.example.com')
    expect(normalizeServerUrl('https://gym.example.com/some/path')).toBe('https://gym.example.com/some/path')
    expect(normalizeServerUrl('https://host/opengym/')).toBe('https://host/opengym')
    expect(normalizeServerUrl('https://host/opengym///')).toBe('https://host/opengym')
  })

  it('rejects empty or unusable input', () => {
    for (const v of ['', '   ', null, undefined, 'not a url at all!!']) {
      expect(normalizeServerUrl(v)).toBe(null)
    }
  })
})

// A release APK pairs with https:// servers only (lib/build-info.ts httpsOnlyBuild). The phone itself
// is no network, and a debug build, the browser or a dev bundle may still use plain http.
describe('httpsRequired', () => {
  it('refuses plain http to another host in a release build', () => {
    expect(httpsRequired('http://192.168.1.20:8080', true)).toBe(true)
    expect(httpsRequired('http://gym.example.com', true)).toBe(true)
  })

  it('lets https through, and http to the phone itself', () => {
    expect(httpsRequired('https://gym.example.com', true)).toBe(false)
    expect(httpsRequired('http://localhost:3000', true)).toBe(false)
    expect(httpsRequired('http://127.0.0.1:3000', true)).toBe(false)
  })

  it('holds nothing back in a debug build or the browser', () => {
    expect(httpsRequired('http://192.168.1.20:8080', false)).toBe(false)
  })
})
