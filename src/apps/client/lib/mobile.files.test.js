// The phone's small files (lib/mobile.ts saveJsonFile: what was chosen for Health Connect, the backup folder), each
// written whole by the app's own plugin (lib/save-file.ts; SaveFileTest.java has how it does that).
import { beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  vi.stubEnv('VITE_MOBILE', '1')
  return { files: new Map(), at: null }
})
vi.mock('@capacitor/core', async () => ({ registerPlugin: (await import('../test/utils/phone-files.ts')).pluginsWith(h) }))
const { readJsonFile, saveJsonFile } = await import('./mobile.ts')

beforeEach(() => { h.files.clear(); h.at = null })

it('a failed write keeps the last one and says so', async () => {
  expect(await readJsonFile('a.json')).toBeNull()
  expect(await saveJsonFile('a.json', { n: 1 })).toBe(true)
  h.at = step => { if (step === 'written') throw new Error('No space left on device') }
  expect(await saveJsonFile('a.json', { n: 2 })).toBe(false)
  expect(await readJsonFile('a.json')).toEqual({ n: 1 })
  expect([...h.files.keys()]).toEqual(['DATA/a.json'])
})

// Up to v0.65 a move deleted the file it replaced first, and earlier versions wrote it in place.
it.each([['gone', undefined], ['cut short', '{"n":']])('the file %s, from an earlier version: the whole one beside it is read', async (_, text) => {
  if (text) h.files.set('DATA/a.json', text)
  h.files.set('DATA/a.next.json', '{"n":3}')
  expect(await readJsonFile('a.json')).toEqual({ n: 3 })
})

it('a leftover never wins over a good file', async () => {
  h.files.set('DATA/a.json', '{"n":5}')
  h.files.set('DATA/a.next.json', '{"n":9}')
  expect(await readJsonFile('a.json')).toEqual({ n: 5 })
})
