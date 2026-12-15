// The MCP server runs on the api's exercise catalogue when it is newer than its own (#252).
import { describe, expect, it } from 'vitest'
import { BUILT_IN_VERSION, activeVersion, builtInCatalogue } from '@forklift/exercise-catalogue'
import { loadServedCatalogue } from '../served-catalogue.ts'

const answer = data => ({ ok: true, status: 200, json: async () => ({ result: { data } }) })
const server = (version, catalogue, asked = []) => async url => {
  asked.push(String(url).replace(/^.*\/api\/trpc\//, ''))
  return answer(String(url).endsWith('exercises.version') ? version : catalogue)
}
const quiet = { log: () => {} }

describe('loadServedCatalogue', () => {
  it('keeps the built-in copy when the server has nothing newer, and asks only for the version', async () => {
    const asked = []
    const r = await loadServedCatalogue('http://api:3000', { ...quiet, fetchImpl: server(BUILT_IN_VERSION, null, asked) })
    expect(r).toBe('built-in')
    expect(asked).toEqual(['exercises.version'])
  })

  it('stays on the built-in copy when the server is unreachable or from before #252', async () => {
    const down = async () => { throw new TypeError('fetch failed') }
    expect(await loadServedCatalogue('http://api:3000', { ...quiet, fetchImpl: down })).toBe('unreachable')
    const old = async () => ({ ok: false, status: 404, json: async () => ({}) })
    expect(await loadServedCatalogue('http://api:3000', { ...quiet, fetchImpl: old })).toBe('unreachable')
    expect(await loadServedCatalogue('not a url', quiet)).toBe('unreachable')
    expect(await loadServedCatalogue('http://gym.example.com', quiet)).toBe('unreachable')
  })

  it('refuses a catalogue that is not whole', async () => {
    const next = { ...BUILT_IN_VERSION, serial: BUILT_IN_VERSION.serial + 1 }
    const r = await loadServedCatalogue('http://api:3000', { ...quiet, fetchImpl: server(next, { ...next, exercises: [] }) })
    expect(r).toBe('invalid')
    expect(activeVersion().serial).toBe(BUILT_IN_VERSION.serial)
  })

  it('runs on a newer one, and the tools see it', async () => {
    const serial = BUILT_IN_VERSION.serial + 1
    const built = builtInCatalogue()
    const next = {
      ...built, serial, version: `${serial}-test`,
      exercises: [...built.exercises, { id: '99001', n: 'served-only press', bp: 'chest', eq: 'barbell', tg: 'pectorals', mg: '', sm: [] }]
    }
    const r = await loadServedCatalogue('http://api:3000', { ...quiet, fetchImpl: server({ serial }, next) })
    expect(r).toBe('served')
    const { EXIDX } = await import('@forklift/core/exercises')
    expect(EXIDX['99001']?.n).toBe('served-only press')
  })
})
