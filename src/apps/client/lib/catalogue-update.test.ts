// The app downloads the server's exercise catalogue when it is newer than any it has (#252).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BUILT_IN_VERSION, builtInCatalogue } from '@forklift/exercise-catalogue'

const stored = { serial: 0, writes: [] as { serial: number; catalogue: string; texts: string }[] }
vi.mock('./catalogue-store.ts', () => ({
  storedSerial: () => stored.serial,
  storeCatalogue: async (serial: number, catalogue: string, texts: string) => {
    stored.writes.push({ serial, catalogue, texts })
  }
}))
const asks = vi.hoisted(() => ({ n: 0 }))
vi.mock('./trpc.ts', () => ({
  trpcClient: {
    exercises: {
      version: {
        query: async () => {
          asks.n++
          return { serial: 0 }
        }
      }
    }
  }
}))
const { checkCatalogue, startCatalogueUpdates } = await import('./catalogue-update.ts')

const next = BUILT_IN_VERSION.serial + 1
const texts = (serial: number) => ({ ...BUILT_IN_VERSION, serial, steps: {}, descriptions: {} })
function server(serial: number, over: { catalogue?: unknown; texts?: unknown } = {}) {
  const asked: string[] = []
  const q = (name: string, data: () => unknown) => ({
    query: async () => {
      asked.push(name)
      return data()
    }
  })
  const client = {
    exercises: {
      version: q('version', () => ({ ...BUILT_IN_VERSION, serial })),
      catalogue: q('catalogue', () => over.catalogue ?? { ...builtInCatalogue(), serial }),
      texts: q('texts', () => over.texts ?? texts(serial))
    }
  }
  return { client: client as never, asked }
}

beforeEach(() => {
  stored.serial = 0
  stored.writes = []
})

describe('checkCatalogue', () => {
  it('asks only for the version when the server has nothing newer', async () => {
    const s = server(BUILT_IN_VERSION.serial)
    expect(await checkCatalogue(s.client)).toBe('current')
    expect(s.asked).toEqual(['version'])
    expect(stored.writes).toEqual([])
  })

  it('downloads and keeps a newer catalogue with its texts', async () => {
    const s = server(next)
    expect(await checkCatalogue(s.client)).toBe('downloaded')
    expect(s.asked.sort()).toEqual(['catalogue', 'texts', 'version'])
    expect(stored.writes).toHaveLength(1)
    expect(stored.writes[0]?.serial).toBe(next)
    expect((JSON.parse(stored.writes[0]?.catalogue ?? '') as { exercises: unknown[] }).exercises.length).toBe(
      builtInCatalogue().exercises.length
    )
  })

  it('does not download again what is already on the device', async () => {
    stored.serial = next
    const s = server(next)
    expect(await checkCatalogue(s.client)).toBe('current')
    expect(stored.writes).toEqual([])
  })

  it('keeps nothing that is not whole, or whose texts belong to another version', async () => {
    expect(await checkCatalogue(server(next, { catalogue: { serial: next, exercises: [] } }).client)).toBe('invalid')
    expect(await checkCatalogue(server(next, { texts: texts(next + 1) }).client)).toBe('invalid')
    expect(stored.writes).toEqual([])
  })
})

describe('startCatalogueUpdates', () => {
  it('waits for a sync of this start, not the one remembered from the last', () => {
    asks.n = 0
    let state = { user: { id: 'u' }, sync: { lastSynced: Date.now() - 60000 } }
    let changed = () => {}
    startCatalogueUpdates({
      getState: () => state,
      subscribe: (fn: (s: unknown) => void) => {
        changed = () => fn(state)
        return () => {}
      }
    } as never)
    changed()
    expect(asks.n).toBe(0)
    state = { ...state, sync: { lastSynced: Date.now() } }
    changed()
    changed()
    expect(asks.n).toBe(1)
  })
})
