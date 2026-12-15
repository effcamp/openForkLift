import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { freshDb, run, setOld, signUp } from '../helpers'
import { countryCodes, offCountryTag } from '@/lib/offCountry'
import { resetRateLimits } from '@/server/ratelimit'

const nutella = JSON.parse(readFileSync(new URL('../fixtures/off-3017620422003.json', import.meta.url), 'utf8'))
let h: Awaited<ReturnType<typeof freshDb>>
let ola: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  ola = await signUp('ola')
})
afterEach(() => {
  vi.unstubAllGlobals()
  resetRateLimits()
})
afterAll(() => h.close())

const offSearch = () => {
  const f = vi.fn(async (_url: string) => new Response(JSON.stringify({ count: 1, products: [nutella.product] }), { status: 200 }))
  vi.stubGlobal('fetch', f)
  return f
}

describe('Open Food Facts country (#59)', () => {
  it('names countries the way Open Food Facts files them', () => {
    expect(offCountryTag('CH')).toBe('en:switzerland')
    expect(offCountryTag('GB')).toBe('en:united-kingdom')
    expect(offCountryTag('US')).toBe('en:united-states')
    expect(offCountryTag('CZ')).toBe('en:czech-republic')
    expect(offCountryTag('BA')).toBe('en:bosnia-and-herzegovina')
    expect(offCountryTag('LC')).toBe('en:saint-lucia')
    expect(offCountryTag('ch')).toBeNull()
    expect(offCountryTag('EU')).toBeNull()
    expect(countryCodes()).toContain('IT')
    expect(countryCodes()).not.toContain('EU')
  })

  it('searches in the chosen country only when asked, and everywhere otherwise', async () => {
    expect((await setOld(ola, { settings: { offCountry: 'IT' } })).settings.offCountry).toBe('IT')
    let f = offSearch()
    expect((await run(ola, 'foods.external', { provider: 'off', q: 'nutella', inCountry: true })).status).toBe(200)
    const url = new URL(String(f.mock.calls[0][0]))
    expect(url.searchParams.get('tagtype_0')).toBe('countries')
    expect(url.searchParams.get('tag_0')).toBe('en:italy')
    f = offSearch()
    await run(ola, 'foods.external', { provider: 'off', q: 'nutella' })
    expect(new URL(String(f.mock.calls[0][0])).searchParams.get('tag_0')).toBeNull()
  })

  it('takes no country without one set, and refuses a made-up one', async () => {
    await setOld(ola, { settings: { offCountry: null } })
    const f = offSearch()
    await run(ola, 'foods.external', { provider: 'off', q: 'nutella', inCountry: true })
    expect(new URL(String(f.mock.calls[0][0])).searchParams.get('tag_0')).toBeNull()
    await expect(setOld(ola, { settings: { offCountry: 'QQ' } })).rejects.toThrow('Unknown country')
    await expect(setOld(ola, { settings: { offCountry: 'switzerland' } })).rejects.toThrow('Invalid string')
  })
})
