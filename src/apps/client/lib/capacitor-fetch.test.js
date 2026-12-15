import { beforeEach, describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({
  request: vi.fn(async () => ({ status: 200, data: '{}' }))
}))

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => true,
    getPlatform: () => 'android'
  },
  CapacitorHttp: { request: native.request }
}))

const { nativeFetch } = await import('./capacitor-fetch.ts')

describe('native transport', () => {
  beforeEach(() => {
    native.request.mockClear()
  })

  it('keeps connection failures short without shortening response reads', async () => {
    await nativeFetch('http://ollama.test/v1/chat/completions', { method: 'POST', body: '{}' })

    expect(native.request).toHaveBeenCalledWith(expect.objectContaining({
      connectTimeout: 30000,
      readTimeout: 40 * 60000
    }))
  })

  it('hands on the answer\'s headers and final URL, for the Cloudflare Access check (#1529)', async () => {
    native.request.mockResolvedValueOnce({ status: 403, data: '<html/>', headers: { 'CF-Ray': '8abc-ZRH' }, url: 'https://gym.test/api/me' })
    const r = await nativeFetch('https://gym.test/api/me')
    expect(r.headers.get('cf-ray')).toBe('8abc-ZRH')
    expect(r.headers.get('x-none')).toBe(null)
    expect(r.url).toBe('https://gym.test/api/me')
  })
})
